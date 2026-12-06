import { prisma } from '$lib/server/db';
import { log, errorFields, requestErrorId } from '$lib/server/logging';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import type { TransactionClient } from '$lib/server/auth';

/**
 * THE MEMBER'S OWN SECURITY ACTIVITY (#1192 C1), and the only code that writes or reads the table.
 * A view for the member, not the audit record: the stdout log stays authoritative and sealed
 * (`docs/logging.md`), though a password change and a two-factor change still have no stdout event
 * of their own (#938, #1082), so for those two this row is the only trace. Only closed kinds and a
 * time: no address, user agent, code or text, so nothing sensitive is stored (ASVS v5.0.0-16.2.5)
 * and nothing can be injected (16.4.1).
 *
 * ONE WRITER PER KIND (the design note, contradiction pass included):
 * - `sign_in`: `createSession`, in the session's own transaction (login, second step, registration).
 * - `sign_in_failed` / `second_factor_failed`: `refuseSignIn`, NOT awaited (below), one kind per step,
 *   because a wrong code after a right password is the one failure that says the password leaked.
 * - `recovery_code_used`: `consumeRecoveryCode`, with the spend, at sign-in and at `disableTotp`.
 * - the rest: the settings, forced-change and admin actions, inside the change's transaction, and
 *   for the two session kinds only when a session was in fact ended.
 */
export const SECURITY_EVENT_KINDS = [
	'sign_in',
	'sign_in_failed',
	'second_factor_failed',
	'recovery_code_used',
	'two_factor_enabled',
	'two_factor_disabled',
	'password_changed',
	'password_reset_by_admin',
	'session_ended',
	'other_sessions_ended'
] as const;
export type SecurityEventKind = (typeof SECURITY_EVENT_KINDS)[number];
export type FailedSignInKind = Extract<
	SecurityEventKind,
	'sign_in_failed' | 'second_factor_failed'
>;

/** How many rows the settings page shows. */
export const SECURITY_ACTIVITY_SHOWN = 20;

/** A run of failures of one kind folds into its first row for at most this long. */
const FAILURE_RUN_MS = 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

function retentionCutoff(now: Date): Date {
	return new Date(now.getTime() - readIntegerSetting('BP_SECURITY_EVENTS_RETENTION_DAYS') * DAY_MS);
}

/** One row, written inside the caller's transaction so the row exists exactly when the change does. */
export async function recordSecurityEvent(
	tx: TransactionClient,
	userId: string,
	kind: Exclude<SecurityEventKind, FailedSignInKind>
): Promise<void> {
	await tx.securityEvent.create({ data: { userId, kind, occurredAt: new Date() } });
}

/**
 * A refused sign-in credential, folded into the member's newest row of the same kind when that row
 * started under `FAILURE_RUN_MS` ago and nothing but failures came after it. A flood is then one row
 * a day per kind, even alternating wrong passwords and wrong codes: storage stays bounded below the
 * limiter's rate, and a flood cannot push a real `sign_in` off the page. The row keeps the time of
 * the FIRST failure, so retention removes the run on the same clock as any row.
 */
async function recordFailedSignIn(userId: string, kind: FailedSignInKind): Promise<void> {
	const now = new Date();
	const run = await prisma.securityEvent.findFirst({
		where: { userId, kind, occurredAt: { gt: new Date(now.getTime() - FAILURE_RUN_MS) } },
		orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
		select: { id: true, occurredAt: true }
	});
	const brokenBy =
		run &&
		(await prisma.securityEvent.count({
			where: { userId, occurredAt: { gte: run.occurredAt }, kind: { notIn: FAILED_KINDS } }
		}));
	if (run && brokenBy === 0) {
		await prisma.securityEvent.update({ where: { id: run.id }, data: { count: { increment: 1 } } });
		return;
	}
	await prisma.securityEvent.create({ data: { userId, kind, occurredAt: now } });
}

const FAILED_KINDS: FailedSignInKind[] = ['sign_in_failed', 'second_factor_failed'];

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

export function noteFailedSignIn(userId: string | null, kind: FailedSignInKind): void {
	const errorId = requestErrorId() ?? crypto.randomUUID();
	setTimeout(() => {
		const key = userId ?? '';
		const next = (chains.get(key) ?? Promise.resolve())
			.then(() => (userId === null ? recordNothing() : recordFailedSignIn(userId, kind)))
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

export type SecurityActivityRow = { kind: SecurityEventKind; occurredAt: Date; count: number };

/** The caller's newest rows within retention. `userId` is in the where clause, never a filter after. */
export async function readSecurityActivity(
	userId: string,
	now = new Date()
): Promise<{ rows: SecurityActivityRow[]; retentionDays: number }> {
	const rows = await prisma.securityEvent.findMany({
		where: { userId, occurredAt: { gte: retentionCutoff(now) } },
		orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
		take: SECURITY_ACTIVITY_SHOWN,
		select: { kind: true, occurredAt: true, count: true }
	});
	return {
		// A stored kind outside the closed set (a later version's, read after a downgrade) is not shown.
		rows: rows.filter((row): row is SecurityActivityRow =>
			(SECURITY_EVENT_KINDS as readonly string[]).includes(row.kind)
		),
		retentionDays: readIntegerSetting('BP_SECURITY_EVENTS_RETENTION_DAYS')
	};
}
