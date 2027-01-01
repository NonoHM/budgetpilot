import { prisma } from '$lib/server/db';
import { log, errorFields, requestErrorId } from '$lib/server/logging';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import type { TransactionClient } from '$lib/server/auth';
import type { RequestOrigin } from '$lib/server/auth/requestOrigin';
import type { ActivityFilter } from '$lib/domain/securityActivity';
import { SUMMARY_ROWS } from '$lib/domain/paging';
import { readDevice } from '$lib/domain/sessionDevice';

/**
 * THE MEMBER'S OWN SECURITY ACTIVITY (#1192 C1), and the only code that writes or
 * reads the table, the resets below apart.
 * A view for the member, not the audit record: the stdout log stays authoritative and sealed
 * (`docs/logging.md`), though a password change and a two-factor change still have no stdout event
 * of their own (#938, #1082), so for those two this row is the only trace. A closed kind, a time and
 * where the request came from (#1642), which `requestOrigin` has already made coarse: a browser and
 * a system from closed sets and the network of the address. Never the address, the user agent, a
 * code or text a client typed, so no credential is stored and nothing can be injected.
 *
 * ONE WRITER PER KIND (the design note, contradiction pass included):
 * - `sign_in`: `createSession`, in the session's own transaction (login, second step, registration).
 * - `sign_in_failed` / `second_factor_failed`: `refuseSignIn`, NOT awaited (below), one kind per step,
 *   because a wrong code after a right password is the one failure that says the password leaked.
 * - `recovery_code_used`: `consumeRecoveryCode`, with the spend, at sign-in and at `disableTotp`.
 * - `password_reset_by_admin` / `password_reset_on_server`: `setTemporaryPassword`, with the reset;
 *   the second is stored with a count of 0 until `serverResets.ts` has put it in the log (#1792).
 * - `two_factor_reset_on_server`: `resetTwoFactor` (#155), stored and logged the same way.
 * - `password_reset_by_mail`: `resetPassword`, by the link sent to the account's address (#2029).
 * - `email_changed`: `writeNewEmail`, with the new address (#2030).
 * - `suspended_by_admin` / `reactivated_by_admin` / `sessions_ended_by_admin`: `suspension.ts`
 *   (#2032, #252), with no origin, since somebody else did it.
 * - the rest: the settings and forced-change actions, inside the change's transaction, and
 *   for the two session kinds only when a session was in fact ended.
 * - `access_token_created` / `access_token_revoked`: the token page's two actions (#1523). Tokens
 *   ended with the account's other sessions are part of that row's event, not one of their own.
 * - `alert_address_erased`: with the change of password or second factor, or the reset, that erased
 *   it (#1886). With no origin when somebody else did the reset.
 * - `api_write` / `api_delete`: `countApiWrite`, with the change (#1731) or the deletion asked for
 *   (#1804) that it counts.
 */
export const SECURITY_EVENT_KINDS = [
	'sign_in',
	'sign_in_failed',
	'second_factor_failed',
	'recovery_code_used',
	'two_factor_enabled',
	'two_factor_replaced',
	'two_factor_disabled',
	'password_changed',
	'password_reset_by_admin',
	'password_reset_on_server',
	'password_reset_by_mail',
	// #2030.
	'email_changed',
	'two_factor_reset_on_server',
	'suspended_by_admin',
	'reactivated_by_admin',
	'sessions_ended_by_admin',
	'session_ended',
	'other_sessions_ended',
	'access_token_created',
	'access_token_revoked',
	// #1458: from here on something about the account leaves the app.
	'alert_push_enabled',
	// #1886: a new password or second factor ended the alerts sent to another address.
	'alert_address_erased',
	'api_write',
	'api_delete'
] as const;
export type SecurityEventKind = (typeof SECURITY_EVENT_KINDS)[number];
export type FailedSignInKind = Extract<
	SecurityEventKind,
	'sign_in_failed' | 'second_factor_failed'
>;

/** What the API counts by the day, each under the setting that limits it. */
const API_LIMITS = {
	api_write: 'BP_API_WRITES_PER_DAY',
	api_delete: 'BP_API_DELETIONS_PER_DAY'
} as const satisfies Partial<Record<SecurityEventKind, string>>;
export type ApiCounter = keyof typeof API_LIMITS;

/** A run of failures of one kind folds into its first row for at most this long. */
const FAILURE_RUN_MS = 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

function retentionCutoff(now: Date): Date {
	return new Date(now.getTime() - readIntegerSetting('BP_SECURITY_EVENTS_RETENTION_DAYS') * DAY_MS);
}

/**
 * One row, written inside the caller's transaction so the row exists exactly when the change does.
 * A reset by somebody else has its own writer (`setTemporaryPassword`, `resetTwoFactor`), which keeps
 * no origin.
 */
export async function recordSecurityEvent(
	tx: TransactionClient,
	userId: string,
	kind: Exclude<
		SecurityEventKind,
		| FailedSignInKind
		| 'password_reset_by_admin'
		| 'password_reset_on_server'
		| 'two_factor_reset_on_server'
		| ApiCounter
	>,
	origin: RequestOrigin | null
): Promise<void> {
	await tx.securityEvent.create({
		data: { userId, kind, occurredAt: new Date(), ...(origin && firstOrigin(origin)) }
	});
}

/**
 * Whether this account has no sign-in from such a browser on such a system in its activity (#2031).
 * Judged on what the activity already keeps, before the sign-in's own row is written. The network is
 * left out: a phone changes it several times a day, and a mail at each sign-in is one nobody reads.
 * So a stranger with the member's own browser and system is not told apart.
 */
export async function isNewBrowser(
	tx: TransactionClient,
	userId: string,
	{ browser, os }: RequestOrigin
): Promise<boolean> {
	const seen = await tx.securityEvent.findFirst({
		where: {
			userId,
			kind: 'sign_in',
			browser,
			os,
			// Null on a row from before the two names were kept: it says nothing of them.
			originVaries: { not: null },
			occurredAt: { gte: retentionCutoff(new Date()) }
		},
		select: { id: true }
	});
	return seen === null;
}

/** What a row keeps of the origin that opened it. `originVaries` null means that none was kept. */
const firstOrigin = (origin: RequestOrigin) => ({ ...origin, originVaries: false });

/**
 * A refused sign-in credential, folded into the member's newest row of the same kind when that row
 * started under `FAILURE_RUN_MS` ago and nothing but failures came after it. A flood is then one row
 * a day per kind, even alternating wrong passwords and wrong codes: storage stays bounded below the
 * limiter's rate, and a flood cannot push a real `sign_in` out of the member's list (off the three rows of the settings, it can). The row keeps the time of
 * the FIRST failure, so retention removes the run on the same clock as any row, and the origin of
 * that failure; `originVaries` says that another one came from elsewhere. A row per origin would
 * give the flood back to whoever rotates addresses.
 */
async function recordFailedSignIn(
	userId: string,
	kind: FailedSignInKind,
	origin: RequestOrigin
): Promise<void> {
	const now = new Date();
	const run = await prisma.securityEvent.findFirst({
		where: { userId, kind, occurredAt: { gt: new Date(now.getTime() - FAILURE_RUN_MS) } },
		orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
		select: {
			id: true,
			occurredAt: true,
			browser: true,
			os: true,
			network: true,
			originVaries: true
		}
	});
	const brokenBy =
		run &&
		(await prisma.securityEvent.count({
			where: { userId, occurredAt: { gte: run.occurredAt }, kind: { notIn: FAILED_KINDS } }
		}));
	if (run && brokenBy === 0) {
		await prisma.securityEvent.update({
			where: { id: run.id },
			data: {
				count: { increment: 1 },
				...(cameFromElsewhere(run, origin) && { originVaries: true })
			}
		});
		return;
	}
	await prisma.securityEvent.create({
		data: { userId, kind, occurredAt: now, ...firstOrigin(origin) }
	});
}

/** The columns as the engine returns them: `readDevice` narrows the two names for display. */
type StoredOrigin = { [Part in keyof RequestOrigin]: string | null } & {
	originVaries: boolean | null;
};

/** Never of a run whose first failure kept no origin (before #1642): there is nothing to compare. */
function cameFromElsewhere(first: StoredOrigin, later: RequestOrigin): boolean {
	return (
		first.originVaries !== null &&
		(first.browser !== later.browser || first.os !== later.os || first.network !== later.network)
	);
}

const FAILED_KINDS: FailedSignInKind[] = ['sign_in_failed', 'second_factor_failed'];

/**
 * Counts one change made through the API (#1731), or one deletion asked for, or says how many seconds until the next one is
 * allowed. One row holds a day of them, from the first: it is what the member sees, and the limit
 * `BP_API_WRITES_PER_DAY`, whatever the number of tokens. In the database, so a restart gives
 * nothing back, and in the change's own transaction, so what is refused is not counted, except where
 * a refusal tells something about an amount (`countBefore`, #1802).
 *
 * The caller holds the member's row (`lockMember`), or two at once would both read the last place.
 */
export async function countApiWrite(
	tx: TransactionClient,
	userId: string,
	origin: RequestOrigin,
	kind: ApiCounter = 'api_write'
): Promise<number | null> {
	const now = Date.now();
	const day = await tx.securityEvent.findFirst({
		where: { userId, kind, occurredAt: { gt: new Date(now - DAY_MS) } },
		orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }]
	});
	if (!day) {
		await tx.securityEvent.create({
			data: { userId, kind, occurredAt: new Date(now), ...firstOrigin(origin) }
		});
		return null;
	}
	if (day.count >= readIntegerSetting(API_LIMITS[kind])) {
		return Math.ceil((day.occurredAt.getTime() + DAY_MS - now) / 1000);
	}
	await tx.securityEvent.update({
		where: { id: day.id },
		data: {
			count: { increment: 1 },
			...(cameFromElsewhere(day, origin) && { originVaries: true })
		}
	});
	return null;
}

/** The same reads and a write that matches nothing, for a refusal with no member (below). */
async function recordNothing(): Promise<void> {
	await prisma.securityEvent.findFirst({ where: { userId: '' }, select: { id: true } });
	await prisma.securityEvent.count({ where: { userId: '' } });
	await prisma.securityEvent.updateMany({ where: { id: '' }, data: { count: { increment: 1 } } });
}

/**
 * Written a second AFTER the refusal, not awaited and not started inside the request: an unknown
 * address has no member to write for, so any write on a known one during the request makes its
 * refusal slower (account enumeration). Measured on SQLite, whose driver is synchronous on the one
 * thread: started at once but not awaited, a known account's refusal was 2.3 ms slower at the median
 * of 40, against 0.1 ms with no write. An unknown address schedules the same reads and a write that
 * matches nothing at the same delay (security review), so a request timed a second later does not
 * tell the two apart either. One chain per member, so refusals landing together fold rather than
 * race. A row lost to a stop inside that second is still in stdout (`authn_login_fail`). A failure is
 * reported as the request's own unexpected error, never swallowed.
 */
const FAILED_SIGN_IN_DELAY_MS = 1000;
const chains = new Map<string, Promise<void>>();

export function noteFailedSignIn(
	userId: string | null,
	kind: FailedSignInKind,
	origin: RequestOrigin
): void {
	const errorId = requestErrorId() ?? crypto.randomUUID();
	setTimeout(() => {
		const key = userId ?? '';
		const next = (chains.get(key) ?? Promise.resolve())
			.then(() => (userId === null ? recordNothing() : recordFailedSignIn(userId, kind, origin)))
			.catch((caught: unknown) =>
				log({
					event: E.requestFailed,
					attributes: { ...errorFields(caught), [A.httpStatus]: 500, [A.errorId]: errorId }
				})
			);
		chains.set(key, next);
		void next.finally(() => {
			if (chains.get(key) === next) chains.delete(key);
		});
	}, FAILED_SIGN_IN_DELAY_MS).unref();
}

/**
 * Deletes every member's rows past retention (ASVS v5.0.0-14.2.7). Called after a sign-in commits,
 * never inside a change's transaction, so it locks no other member's rows during their change. The
 * read below filters by the same cutoff, so a row past retention is never shown in between.
 */
export async function pruneSecurityEvents(now = new Date()): Promise<void> {
	await prisma.securityEvent.deleteMany({ where: { occurredAt: { lt: retentionCutoff(now) } } });
}

export type SecurityActivityRow = {
	id: string;
	kind: SecurityEventKind;
	occurredAt: Date;
	count: number;
	/** Null when none was kept (before #1642, an administrator's reset): the line has no detail. */
	origin: RequestOrigin | null;
	/** Other failures of the run came from another device or network than `origin`, the first one's. */
	originVaries: boolean;
};

/** What the list can be narrowed to. `other` is every change that is not a sign-in. */
const ACTIVITY_KINDS: Record<ActivityFilter, SecurityEventKind[]> = {
	sign_in: ['sign_in'],
	failed: FAILED_KINDS,
	other: SECURITY_EVENT_KINDS.filter(
		(kind) => kind !== 'sign_in' && !(FAILED_KINDS as string[]).includes(kind)
	)
};

/**
 * The caller's rows within retention, the newest first. `userId` is in the where clause, never a
 * filter after. A stored kind outside the closed set (a later version's, read after a downgrade) is
 * neither shown nor counted.
 */
const activityOf = (userId: string, filter: ActivityFilter | null, now: Date) => ({
	userId,
	occurredAt: { gte: retentionCutoff(now) },
	kind: { in: filter ? ACTIVITY_KINDS[filter] : [...SECURITY_EVENT_KINDS] }
});

export const countSecurityActivity = (
	userId: string,
	most: number,
	filter: ActivityFilter | null = null
) => prisma.securityEvent.count({ where: activityOf(userId, filter, new Date()), take: most });

export async function readSecurityActivity(
	userId: string,
	{ skip, take }: { skip: number; take: number } = { skip: 0, take: SUMMARY_ROWS },
	filter: ActivityFilter | null = null
): Promise<SecurityActivityRow[]> {
	const rows = await prisma.securityEvent.findMany({
		where: activityOf(userId, filter, new Date()),
		orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
		skip,
		take,
		select: {
			id: true,
			kind: true,
			occurredAt: true,
			count: true,
			browser: true,
			os: true,
			network: true,
			originVaries: true
		}
	});
	return rows.map(({ id, kind, occurredAt, count, originVaries, ...stored }) => ({
		id,
		kind: kind as SecurityEventKind,
		occurredAt,
		count,
		origin: originVaries === null ? null : { ...readDevice(stored), network: stored.network },
		originVaries: originVaries === true
	}));
}

export const securityActivityRetentionDays = () =>
	readIntegerSetting('BP_SECURITY_EVENTS_RETENTION_DAYS');
