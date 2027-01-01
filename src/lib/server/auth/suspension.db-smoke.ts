import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { isHttpError, isRedirect, type Cookies } from '@sveltejs/kit';
import * as OTPAuth from 'otpauth';
import { env } from '$env/dynamic/private';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import * as m from '$lib/paraglide/messages';
import {
	createSession,
	hashPassword,
	readSessionUser,
	SESSION_COOKIE,
	SignInSuperseded
} from '$lib/server/auth';
import {
	createAccessToken,
	isAccessTokenLive,
	verifyAccessToken
} from '$lib/server/auth/accessTokens';
import { UNCLAIMED } from '$lib/server/auth/administrators';
import { createInvitation, findValidInvitationByToken } from '$lib/server/auth/invitations';
import { createMfaChallenge, MFA_PENDING_COOKIE } from '$lib/server/auth/mfaChallenge';
import { SIGN_IN_REFUSED, SIGN_IN_REFUSED_HEADER } from '$lib/server/auth/signInRefusal';
import { encryptTotpSecret, generateTotpSecretBase32 } from '$lib/server/auth/totp';
import { prisma } from '$lib/server/db';
import { EVENT } from '$lib/server/logging/names';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions as adminActions } from '../../../routes/admin/+page.server';
import { actions as loginActions } from '../../../routes/login/+page.server';
import { actions as codeActions } from '../../../routes/login/verify-totp/+page.server';
import { actions as settingsActions } from '../../../routes/settings/+page.server';
import { actions as tokenActions } from '../../../routes/settings/api/+page.server';

/**
 * #2032 and #252 against a real engine: an administrator suspends a member, lets them back in, or
 * ends their sessions. Every step is the real route action and every verdict is read from the rows.
 * The link of a forgotten password is `passwordReset.db-smoke.ts`'s, the alerts are
 * `alerts/push.db-smoke.ts`'s.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const written = vi.hoisted(() => ({
	events: [] as { event: string; attributes: Record<string, unknown> }[]
}));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: (typeof written.events)[number]) => void written.events.push(event)
}));

const PASSWORD = 'suspension-smoke-password';
/** The races are run this many times: one round can miss the overlap. */
const ROUNDS = 8;
let passwordHash: string;

/** A network of its own per call, so that no limiter of an earlier call or run answers. */
const freshAddress = () => {
	const id = crypto.randomUUID();
	return `2001:${id.slice(9, 13)}:${id.slice(14, 18)}:${id.slice(19, 23)}::1`;
};

beforeAll(async () => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
	env.ORIGIN = 'http://localhost';
	passwordHash = await hashPassword(PASSWORD);
});

afterEach(async () => {
	await removeEveryone();
	written.events.length = 0;
});

const removeEveryone = () =>
	prisma.user.deleteMany({ where: { email: { startsWith: 'suspension-' } } });

interface Person {
	id: string;
	email: string;
	secret: string;
}

async function person(
	role: 'ADMIN' | 'USER' = 'USER',
	{ totp = false, ...data }: { totp?: boolean } & Record<string, unknown> = {}
): Promise<Person> {
	const secret = generateTotpSecretBase32();
	const { id, email } = await prisma.user.create({
		data: {
			email: `suspension-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash,
			role,
			...(totp && { totpEnabled: true, totpSecretEncrypted: encryptTotpSecret(secret) }),
			...data
		}
	});
	return { id, email, secret };
}

type Jar = ReturnType<typeof jar>;
function jar() {
	const values = new Map<string, string>();
	const cookies = {
		get: (name: string) => values.get(name),
		set: (name: string, value: string) => void values.set(name, value),
		delete: (name: string) => void values.delete(name)
	} as unknown as Cookies;
	return { cookies, value: (name: string) => values.get(name) };
}

async function signedIn({ id }: Person): Promise<Jar> {
	const browser = jar();
	await createSession(id, browser.cookies, null);
	return browser;
}
const userOf = (browser: Jar) => readSessionUser(browser.value(SESSION_COOKIE));

/** One request, its session resolved first as the hook does, so that two can overlap. */
async function request(
	actions: object,
	action: string,
	browser: Jar,
	fields: Record<string, string>
): Promise<() => Promise<Record<string, unknown>>> {
	const user = await userOf(browser);
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	const headers: Record<string, string> = {};
	const event = requestEvent({
		cookies: browser.cookies,
		getClientAddress: freshAddress,
		request: new Request('http://localhost/', { method: 'POST', body }),
		setHeaders: (set: Record<string, string>) => void Object.assign(headers, set),
		locals: { user }
	});
	return async () => {
		try {
			const run = (actions as Record<string, (e: unknown) => unknown>)[action];
			const answer = (await run(event)) as { status?: number; data?: object } | undefined;
			return answer?.status
				? { status: answer.status, ...answer.data, headers }
				: { ...answer, headers };
		} catch (thrown) {
			if (isRedirect(thrown)) return { location: thrown.location };
			if (isHttpError(thrown)) return { httpError: thrown.status };
			throw thrown;
		}
	};
}

type AccountAction = 'suspendUser' | 'reactivateUser' | 'endSessions' | 'resetPassword' | 'setRole';
const ask = (
	browser: Jar,
	action: AccountAction,
	targetUserId: string,
	fields: Record<string, string> = {}
) =>
	request(adminActions, action, browser, {
		[REAUTH_FIELDS.password]: PASSWORD,
		targetUserId,
		...fields
	});
const act = async (...given: Parameters<typeof ask>) => (await ask(...given))();

/** An administrator, already signed in, and what they do to somebody. */
async function administrator() {
	const account = await person('ADMIN');
	const browser = await signedIn(account);
	return {
		...account,
		browser,
		suspend: (who: Person) => act(browser, 'suspendUser', who.id),
		reactivate: (who: Person) => act(browser, 'reactivateUser', who.id),
		endSessions: (who: Person) => act(browser, 'endSessions', who.id)
	};
}

const signIn = async ({ email }: Person, password = PASSWORD, browser = jar()) => ({
	answer: await (await request(loginActions, 'default', browser, { email, password }))(),
	browser
});
const enterCode = async ({ secret }: Person, browser: Jar) =>
	(
		await request(codeActions, 'default', browser, {
			code: new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate()
		})
	)();

const tokenOf = ({ id }: Person) =>
	prisma.$transaction((tx) =>
		createAccessToken(tx, id, { name: 'script', days: 90, scopes: ['accounts:read'] })
	);
const sessionsOf = ({ id }: Person) => prisma.session.count({ where: { userId: id } });
const isSuspended = async ({ id }: Person) =>
	(await prisma.user.findUniqueOrThrow({ where: { id } })).suspendedAt !== null;
const kindsOf = async ({ id }: Person) =>
	(
		await prisma.securityEvent.findMany({
			where: { userId: id, kind: { endsWith: '_by_admin' } },
			orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }]
		})
	).map(({ kind, browser, os, network }) => ({ kind, origin: browser ?? os ?? network }));
const adminLines = () =>
	written.events
		.filter(({ event }) => event === EVENT.authzAdmin)
		.map(({ attributes }) => attributes['budgetpilot.admin.action']);
/** The administrators somebody can sign in as. */
const activeAdministrators = () =>
	prisma.user.count({
		where: {
			role: 'ADMIN',
			suspendedAt: null,
			passwordHash: { not: UNCLAIMED },
			email: { startsWith: 'suspension-' }
		}
	});

/** What anybody is told whose password is wrong, and what a proxy reads beside it. */
const WRONG = {
	status: 400,
	error: m.login_error_invalid_credentials(),
	headers: { [SIGN_IN_REFUSED_HEADER]: SIGN_IN_REFUSED }
};

describe('suspending a member', () => {
	it('ends every session and access token, and keeps the account and its data', async () => {
		const [admin, member] = [await administrator(), await person()];
		const browsers = [await signedIn(member), await signedIn(member)];
		const { token } = await tokenOf(member);
		await prisma.netWorthAccount.create({
			data: {
				userId: member.id,
				name: 'Everyday',
				type: 'checking',
				balanceCents: 1234n,
				currency: 'EUR',
				exponent: 2
			}
		});
		// Calibration: both open the account before.
		expect(await userOf(browsers[0])).toMatchObject({ id: member.id });
		expect((await verifyAccessToken(token)).ok).toBe(true);

		expect(await admin.suspend(member)).toMatchObject({
			accessSuccess: m.admin_suspend_success()
		});

		expect(await isSuspended(member)).toBe(true);
		for (const browser of browsers) expect(await userOf(browser)).toBeNull();
		expect(await verifyAccessToken(token)).toMatchObject({ ok: false, reason: 'revoked' });
		expect(await prisma.netWorthAccount.count({ where: { userId: member.id } })).toBe(1);
		// The administrator's own session goes on, and nobody else is touched.
		expect(await userOf(admin.browser)).toMatchObject({ id: admin.id });
		expect(await isSuspended(admin)).toBe(false);
	});

	// An older version of the app, back on this database, opens an account the column keeps out.
	it('is not opened by a session or a token that the suspension did not end', async () => {
		const member = await person();
		const browser = await signedIn(member);
		const { token } = await tokenOf(member);
		const { id: tokenId } = await prisma.personalAccessToken.findFirstOrThrow({
			where: { userId: member.id }
		});
		const writes = () =>
			prisma.$transaction((tx) => isAccessTokenLive(tx, { userId: member.id, tokenId }));
		expect(await writes()).toBe(true);

		await prisma.user.update({ where: { id: member.id }, data: { suspendedAt: new Date() } });

		expect(await userOf(browser)).toBeNull();
		expect(await verifyAccessToken(token)).toMatchObject({ ok: false, reason: 'revoked' });
		expect(await writes()).toBe(false);
	});

	it('is kept in the member’s security activity and in the log, without where it came from', async () => {
		const [admin, member] = [await administrator(), await person()];
		await tokenOf(member);
		await admin.suspend(member);
		await admin.reactivate(member);

		expect(await kindsOf(member)).toEqual([
			{ kind: 'suspended_by_admin', origin: null },
			{ kind: 'reactivated_by_admin', origin: null }
		]);
		expect(adminLines()).toEqual(['suspend_user', 'reactivate_user']);
		expect(
			written.events
				.filter(({ event }) => event === EVENT.authnTokenRevoked)
				.map(({ attributes }) => attributes)
		).toMatchObject([{ 'budgetpilot.token.revoked_by': 'suspended_by_admin' }]);
	});

	it('sent twice, changes and records once, and keeps the first date', async () => {
		const [admin, member] = [await administrator(), await person()];
		await admin.suspend(member);
		const { suspendedAt } = await prisma.user.findUniqueOrThrow({ where: { id: member.id } });
		expect(await admin.suspend(member)).toMatchObject({
			accessSuccess: m.admin_suspend_success()
		});
		expect((await prisma.user.findUniqueOrThrow({ where: { id: member.id } })).suspendedAt).toEqual(
			suspendedAt
		);
		await admin.reactivate(member);
		await admin.reactivate(member);
		expect(await kindsOf(member)).toHaveLength(2);
		expect(adminLines()).toEqual(['suspend_user', 'reactivate_user']);
	});

	it.each(['suspendUser', 'reactivateUser', 'endSessions'] as const)(
		'%s asks the administrator for their own password first',
		async (action) => {
			const [admin, member] = [await administrator(), await person()];
			const browser = await signedIn(member);
			if (action === 'reactivateUser') await admin.suspend(member);
			const before = await prisma.user.findUniqueOrThrow({ where: { id: member.id } });

			const answer = await act(admin.browser, action, member.id, {
				[REAUTH_FIELDS.password]: 'not-the-password'
			});

			expect(answer).toMatchObject({ status: 400, accessError: expect.any(String) });
			const after = await prisma.user.findUniqueOrThrow({ where: { id: member.id } });
			expect(after.suspendedAt).toEqual(before.suspendedAt);
			if (action !== 'reactivateUser') expect(await userOf(browser)).not.toBeNull();
		}
	);

	it.each(['suspendUser', 'reactivateUser', 'endSessions'] as const)(
		'%s refuses an account that does not exist, and one’s own',
		async (action) => {
			const admin = await administrator();
			expect(await act(admin.browser, action, 'nobody')).toMatchObject({
				status: 404,
				accessError: m.admin_error_user_not_found()
			});
			expect(await act(admin.browser, action, admin.id)).toMatchObject({
				status: 400,
				accessError: m.admin_error_self_access()
			});
			expect(await isSuspended(admin)).toBe(false);
			expect(await userOf(admin.browser)).not.toBeNull();
		}
	);
});

describe('a suspended member', () => {
	it('is told what a wrong password is told, with the right one', async () => {
		const [admin, member] = [await administrator(), await person()];
		await admin.suspend(member);

		const right = await signIn(member);
		const wrong = await signIn(member, 'not-the-password-at-all');

		expect(right.answer).toEqual(WRONG);
		expect(wrong.answer).toEqual(WRONG);
		expect(right.browser.value(SESSION_COOKIE)).toBeUndefined();
		expect(await sessionsOf(member)).toBe(0);
		// The log alone says which one it was.
		expect(
			written.events
				.filter(({ event }) => event === EVENT.authnLoginFail)
				.map(({ attributes }) => attributes['budgetpilot.authn.reason'])
		).toEqual(['suspended', 'wrong_password']);
	});

	it('is not sent to the code step, which would say that the password is right', async () => {
		const [admin, member] = [await administrator(), await person('USER', { totp: true })];
		// Calibration: an active one is.
		expect((await signIn(member)).answer.location).toMatch(/^\/login\/verify-totp/);
		await admin.suspend(member);

		const { answer, browser } = await signIn(member);
		expect(answer).toEqual(WRONG);
		expect(browser.value(MFA_PENDING_COOKIE)).toBeUndefined();
		expect(await prisma.pendingMfaChallenge.count({ where: { userId: member.id } })).toBe(0);
	});

	it('is not told that a temporary password has ended either', async () => {
		const [admin, member] = [
			await administrator(),
			await person('USER', { forcePasswordChange: true })
		];
		expect((await signIn(member)).answer.error).toBe(m.login_error_temporary_password_ended());
		await admin.suspend(member);
		expect((await signIn(member)).answer).toEqual(WRONG);
	});

	it('cannot finish a sign-in that was waiting for its code', async () => {
		const [admin, member] = [await administrator(), await person('USER', { totp: true })];
		const { browser } = await signIn(member);
		await admin.suspend(member);
		expect((await enterCode(member, browser)).location).toMatch(/^\/login/);
		expect(await sessionsOf(member)).toBe(0);
	});

	it('gets neither a session nor a code step from whatever door: every one ends in these two functions', async () => {
		const [admin, member] = [await administrator(), await person()];
		await admin.suspend(member);
		const browser = jar();
		await expect(createSession(member.id, browser.cookies, null)).rejects.toThrow(SignInSuperseded);
		const proved = { passwordHash, totpEnabled: false };
		await expect(createMfaChallenge(member.id, proved, browser.cookies)).rejects.toThrow(
			SignInSuperseded
		);
		expect(browser.value(MFA_PENDING_COOKIE)).toBeUndefined();
		expect(browser.value(SESSION_COOKIE)).toBeUndefined();
		expect(await sessionsOf(member)).toBe(0);
	});

	it('stays out with a password an administrator resets meanwhile', async () => {
		const [admin, member] = [await administrator(), await person()];
		await admin.suspend(member);
		const { temporaryPassword } = await act(admin.browser, 'resetPassword', member.id);
		expect(temporaryPassword).toBeTypeOf('string');
		expect((await signIn(member, temporaryPassword as string)).answer).toEqual(WRONG);
		await admin.reactivate(member);
		expect((await signIn(member, temporaryPassword as string)).answer).toEqual({ location: '/' });
	});

	it('signing in, or making a token, at the same moment, never keeps a way in', async () => {
		const admin = await administrator();
		for (let round = 0; round < ROUNDS; round += 1) {
			const member = await person();
			const makeToken = await request(tokenActions, 'createAccessToken', await signedIn(member), {
				[REAUTH_FIELDS.password]: PASSWORD,
				name: 'script',
				days: '90',
				scope: 'accounts:read'
			});
			await Promise.all([signIn(member), admin.suspend(member), makeToken()]);
			expect(await isSuspended(member)).toBe(true);
			expect(await sessionsOf(member)).toBe(0);
			expect(
				await prisma.personalAccessToken.count({ where: { userId: member.id, revokedAt: null } })
			).toBe(0);
		}
	}, 60_000);

	// The code step takes its challenge and then the account's row, the suspension the other way round.
	it('entering the code at the same moment, keeps no way in and breaks neither', async () => {
		const admin = await administrator();
		for (let round = 0; round < ROUNDS; round += 1) {
			const member = await person('USER', { totp: true });
			const { browser } = await signIn(member);
			const [entered, suspended] = await Promise.all([
				enterCode(member, browser),
				admin.suspend(member)
			]);
			expect(entered.location).toMatch(/^\//);
			expect(suspended).toMatchObject({ accessSuccess: m.admin_suspend_success() });
			expect(await userOf(browser)).toBeNull();
			expect(await sessionsOf(member)).toBe(0);
		}
	}, 60_000);
});

describe('reactivating a member', () => {
	it('opens sign-in again, and nothing that had ended', async () => {
		const [admin, member] = [await administrator(), await person()];
		const old = await signedIn(member);
		const { token } = await tokenOf(member);
		await admin.suspend(member);

		expect(await admin.reactivate(member)).toMatchObject({
			accessSuccess: m.admin_reactivate_success()
		});

		expect(await isSuspended(member)).toBe(false);
		expect(await userOf(old)).toBeNull();
		expect((await verifyAccessToken(token)).ok).toBe(false);
		const { answer, browser } = await signIn(member);
		expect(answer).toEqual({ location: '/' });
		expect(await userOf(browser)).toMatchObject({ id: member.id });
	});
});

describe('the administrators', () => {
	it('one can suspend another, whose request already sent changes nothing', async () => {
		const [admin, other, member] = [await administrator(), await administrator(), await person()];
		const late = await ask(other.browser, 'suspendUser', member.id);
		await admin.suspend(other);
		expect(await late()).not.toHaveProperty('accessSuccess');
		expect(await isSuspended(member)).toBe(false);
		expect(await activeAdministrators()).toBe(1);
	});

	it('suspended, leaves no invitation they made to come back through', async () => {
		const [admin, other] = [await administrator(), await administrator()];
		const [theirs, kept] = [
			await createInvitation(other.id, null),
			await createInvitation(admin.id, null)
		];
		await admin.suspend(other);
		expect(await findValidInvitationByToken(theirs.token)).toBeNull();
		expect(await findValidInvitationByToken(kept.token)).not.toBeNull();
		await admin.reactivate(other);
		expect(await findValidInvitationByToken(theirs.token)).toBeNull();
	});

	it('suspended, no longer counts: the one who is left cannot leave', async () => {
		const [admin, other] = [await administrator(), await administrator()];
		await admin.suspend(other);
		const leave = await request(settingsActions, 'deleteAccount', admin.browser, {
			[REAUTH_FIELDS.password]: PASSWORD,
			confirmation: m.settings_delete_confirmation_phrase()
		});
		expect(await leave()).toMatchObject({
			status: 400,
			deleteError: m.settings_error_last_admin()
		});
		expect(await activeAdministrators()).toBe(1);
	});

	it('suspending each other at the same moment, one stays', async () => {
		const left: number[] = [];
		for (let round = 0; round < ROUNDS; round += 1) {
			const [a, b] = [await administrator(), await administrator()];
			const both = [
				await ask(a.browser, 'suspendUser', b.id),
				await ask(b.browser, 'suspendUser', a.id)
			];
			await Promise.all(both.map((send) => send()));
			left.push(await activeAdministrators());
			await removeEveryone();
		}
		expect(left).toEqual(Array.from({ length: ROUNDS }, () => 1));
	}, 60_000);

	it('one leaving while suspending the other from a second tab, one stays', async () => {
		const left: number[] = [];
		for (let round = 0; round < ROUNDS; round += 1) {
			const [a, b] = [await administrator(), await administrator()];
			const both = [
				await ask(await signedIn(a), 'suspendUser', b.id),
				await request(settingsActions, 'deleteAccount', a.browser, {
					[REAUTH_FIELDS.password]: PASSWORD,
					confirmation: m.settings_delete_confirmation_phrase()
				})
			];
			await Promise.all(both.map((send) => send()));
			left.push(await activeAdministrators());
			await removeEveryone();
		}
		expect(left).toEqual(Array.from({ length: ROUNDS }, () => 1));
	}, 60_000);
});

describe('ending a member’s sessions (#252)', () => {
	it('ends every way in there is, and leaves the password', async () => {
		const [admin, member, other] = [await administrator(), await person(), await person()];
		const [browser, elsewhere] = [await signedIn(member), await signedIn(other)];
		const { token } = await tokenOf(member);

		expect(await admin.endSessions(member)).toMatchObject({
			accessSuccess: m.admin_end_sessions_success()
		});

		expect(await userOf(browser)).toBeNull();
		expect((await verifyAccessToken(token)).ok).toBe(false);
		expect(await userOf(elsewhere)).toMatchObject({ id: other.id });
		expect(await isSuspended(member)).toBe(false);
		expect((await signIn(member)).answer).toEqual({ location: '/' });
		expect(await kindsOf(member)).toEqual([{ kind: 'sessions_ended_by_admin', origin: null }]);
		expect(adminLines()).toEqual(['end_sessions']);
	});

	it('sends a sign-in waiting for its code back to the password', async () => {
		const [admin, member] = [await administrator(), await person('USER', { totp: true })];
		const { browser } = await signIn(member);
		await admin.endSessions(member);
		expect((await enterCode(member, browser)).location).toMatch(/^\/login/);
		expect(await sessionsOf(member)).toBe(0);
	});

	it('records nothing when there was none to end', async () => {
		const [admin, member] = [await administrator(), await person()];
		expect(await admin.endSessions(member)).toMatchObject({
			accessSuccess: m.admin_end_sessions_success()
		});
		expect(await kindsOf(member)).toEqual([]);
		expect(adminLines()).toEqual([]);
	});
});
