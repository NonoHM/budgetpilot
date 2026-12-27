import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as OTPAuth from 'otpauth';
import type { Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import {
	applySessionSettings,
	commitWithRotatedToken,
	createSession,
	hashPassword,
	hashSessionToken,
	readAccessConfirmedUntil,
	readSessionUser,
	SESSION_COOKIE
} from '$lib/server/auth';
import { encryptTotpSecret, generateTotpSecretBase32 } from '$lib/server/auth/totp';
import * as m from '$lib/paraglide/messages';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * Ending sessions, against a real engine: one factor of the member's choice, then a window on the
 * session that proved it (`Session.accessConfirmedUntil`). Every test drives the REAL action, with
 * `locals.user` resolved from the cookie as the hook does, and reads the outcome from the rows: a
 * unit spec's fake decides for itself whether a window is open.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly. It refuses to fall back to the default local ' +
			'SQLite file.'
	);
}

if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'DATABASE_URL points at dev.db, the default local development database. Point it at a ' +
			'throwaway database instead.'
	);
}

const PASSWORD = 'access-smoke-password';
const MINUTE = 60_000;
const created: string[] = [];

let addressCounter = 0;
const freshAddress = () => `192.0.2.${++addressCounter}`;

/** A browser holding one cookie, which a response may replace. */
function browser() {
	let token = '';
	const cookies = {
		get: (name: string) => (name === SESSION_COOKIE ? token : undefined),
		set: (name: string, value: string) => {
			if (name === SESSION_COOKIE) token = value;
		}
	} as unknown as Cookies;
	return { cookies, token: () => token };
}

async function seedAccount(totpSecret?: string): Promise<string> {
	const user = await prisma.user.create({
		data: {
			email: `access-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: await hashPassword(PASSWORD),
			...(totpSecret
				? { totpEnabled: true, totpSecretEncrypted: encryptTotpSecret(totpSecret) }
				: {})
		},
		select: { id: true }
	});
	created.push(user.id);
	return user.id;
}

async function signIn(userId: string) {
	const holder = browser();
	await createSession(userId, holder.cookies, null);
	const { id } = await prisma.session.findUniqueOrThrow({
		where: { tokenHash: hashSessionToken(holder.token()) },
		select: { id: true }
	});
	return { ...holder, id };
}
type SignedIn = Awaited<ReturnType<typeof signIn>>;

type Result = { status?: number; data?: { sessionsError?: string }; sessionsSuccess?: string };

async function post(
	action: 'revokeSession' | 'revokeOtherSessions',
	from: SignedIn,
	fields: Record<string, string>
): Promise<Result> {
	const { actions } = await import('../../../routes/settings/+page.server');
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	const run = actions[action] as unknown as (event: unknown) => Promise<Result>;
	return run(
		requestEvent({
			cookies: from.cookies,
			getClientAddress: freshAddress,
			request: new Request('http://localhost/settings', { method: 'POST', body }),
			locals: { user: await readSessionUser(from.token()) }
		})
	);
}

const codeFor = (secret: string) =>
	new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();

const isLive = async (session: SignedIn) => (await readSessionUser(session.token())) !== null;

async function confirmedUntil(session: SignedIn): Promise<Date | null> {
	const row = await prisma.session.findUniqueOrThrow({
		where: { id: session.id },
		select: { accessConfirmedUntil: true }
	});
	return row.accessConfirmedUntil;
}

const setWindow = (session: SignedIn, until: Date) =>
	prisma.session.update({ where: { id: session.id }, data: { accessConfirmedUntil: until } });

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'c3'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'd4'.repeat(32);
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

describe("one factor, of the member's choice", () => {
	it('the authenticator code alone ends a session', async () => {
		expect.assertions(2);
		const secret = generateTotpSecretBase32();
		const userId = await seedAccount(secret);
		const here = await signIn(userId);
		const phone = await signIn(userId);

		const result = await post('revokeSession', here, {
			sessionId: phone.id,
			[REAUTH_FIELDS.code]: codeFor(secret)
		});

		expect(result.sessionsSuccess).toBe(m.settings_success_session_revoked());
		expect(await isLive(phone)).toBe(false);
	});

	it('a code ends nothing on an account without a second factor', async () => {
		expect.assertions(2);
		const userId = await seedAccount();
		const here = await signIn(userId);
		const phone = await signIn(userId);

		const result = await post('revokeSession', here, {
			sessionId: phone.id,
			[REAUTH_FIELDS.code]: '123456'
		});

		expect(result.status).toBe(400);
		expect(await isLive(phone)).toBe(true);
	});
});

describe('the window a proof opens', () => {
	it('lets the same session end another one with no secret, for the configured minutes', async () => {
		expect.assertions(5);
		const userId = await seedAccount();
		const here = await signIn(userId);
		const phone = await signIn(userId);
		const tablet = await signIn(userId);
		expect(await confirmedUntil(here)).toBeNull();

		const before = Date.now();
		await post('revokeSession', here, { sessionId: phone.id, [REAUTH_FIELDS.password]: PASSWORD });
		const until = (await confirmedUntil(here))?.getTime() ?? 0;
		expect(until).toBeGreaterThanOrEqual(before + 15 * MINUTE);
		expect(until).toBeLessThanOrEqual(Date.now() + 15 * MINUTE);

		const result = await post('revokeSession', here, { sessionId: tablet.id });
		expect(result.sessionsSuccess).toBe(m.settings_success_session_revoked());
		expect(await isLive(tablet)).toBe(false);
	});

	it('is not extended by using it', async () => {
		expect.assertions(2);
		const userId = await seedAccount();
		const here = await signIn(userId);
		await signIn(userId);
		const until = new Date(Date.now() + 2 * MINUTE);
		await setWindow(here, until);

		const result = await post('revokeOtherSessions', here, {});

		expect(result.sessionsSuccess).toBe(m.settings_success_sessions_revoked());
		expect(await confirmedUntil(here)).toEqual(until);
	});

	it('once over, asks again and ends nothing', async () => {
		expect.assertions(3);
		const userId = await seedAccount();
		const here = await signIn(userId);
		const phone = await signIn(userId);
		await setWindow(here, new Date(Date.now() - 1));

		const result = await post('revokeOtherSessions', here, {});

		expect(result.status).toBe(400);
		expect(result.data?.sessionsError).toBe(m.reauth_error_confirmation_needed());
		expect(await isLive(phone)).toBe(true);
	});

	it('belongs to the session that proved it, not to the account', async () => {
		expect.assertions(2);
		const userId = await seedAccount();
		const here = await signIn(userId);
		const phone = await signIn(userId);
		await setWindow(here, new Date(Date.now() + 5 * MINUTE));

		const result = await post('revokeOtherSessions', phone, {});

		expect(result.data?.sessionsError).toBe(m.reauth_error_confirmation_needed());
		expect(await isLive(here)).toBe(true);
	});

	it('does not excuse a wrong secret', async () => {
		expect.assertions(2);
		const userId = await seedAccount();
		const here = await signIn(userId);
		const phone = await signIn(userId);
		await setWindow(here, new Date(Date.now() + 5 * MINUTE));

		const result = await post('revokeOtherSessions', here, { [REAUTH_FIELDS.password]: 'not-it' });

		expect(result.data?.sessionsError).toBe(m.reauth_error_password());
		expect(await isLive(phone)).toBe(true);
	});

	// The proof is right and the action is refused, so nothing commits and no token rotates: a window
	// opened here would belong to a token that a copied cookie still carries.
	it('is not opened by an action that is then refused', async () => {
		expect.assertions(2);
		const here = await signIn(await seedAccount());

		const result = await post('revokeSession', here, {
			sessionId: 'no-such-session',
			[REAUTH_FIELDS.password]: PASSWORD
		});

		expect(result.status).toBe(404);
		expect(await confirmedUntil(here)).toBeNull();
	});

	// The proof belongs to the secrets that gave it: a password changed since must be asked again.
	it('is not open for a session ended or expired since the request began', async () => {
		const userId = await seedAccount();
		const session = await signIn(userId);
		const now = new Date();
		const read = () => readAccessConfirmedUntil({ id: userId, sessionId: session.id }, now);
		const write = (data: {
			accessConfirmedUntil?: Date;
			revokedAt?: Date | null;
			expiresAt?: Date;
		}) => prisma.session.update({ where: { id: session.id }, data });

		await write({ accessConfirmedUntil: new Date(now.getTime() + 10 * MINUTE) });
		expect(await read()).not.toBeNull();
		await write({ revokedAt: now });
		expect(await read()).toBeNull();
		await write({ revokedAt: null, expiresAt: new Date(now.getTime() - MINUTE) });
		expect(await read()).toBeNull();
	});

	it('is closed by any other re-authenticated change', async () => {
		expect.assertions(2);
		const userId = await seedAccount();
		const here = await signIn(userId);
		await setWindow(here, new Date(Date.now() + 5 * MINUTE));
		const user = await readSessionUser(here.token());

		await commitWithRotatedToken(user!, here.cookies, async () => {});

		expect(await isLive(here)).toBe(true);
		expect(await confirmedUntil(here)).toBeNull();
	});

	it('is brought within a lowered setting at the next start, never lengthened', async () => {
		expect.assertions(2);
		const userId = await seedAccount();
		const long = await signIn(userId);
		const short = await signIn(userId);
		const now = new Date();
		const soon = new Date(now.getTime() + 2 * MINUTE);
		await setWindow(long, new Date(now.getTime() + 120 * MINUTE));
		await setWindow(short, soon);

		await applySessionSettings(now);

		expect(await confirmedUntil(long)).toEqual(new Date(now.getTime() + 15 * MINUTE));
		expect(await confirmedUntil(short)).toEqual(soon);
	});
});

describe('guessing codes', () => {
	// The code alone is enough here, so nothing slows a guess but the counter: checked then recorded,
	// every request of a burst read « under the limit » (#714).
	it('a wrong code then a burst of 14 has at most 5 judged in all', async () => {
		expect.assertions(3);
		const secret = generateTotpSecretBase32();
		const userId = await seedAccount(secret);
		const here = await signIn(userId);
		const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
		const wrong: string[] = [];
		for (let n = 0; wrong.length < 15; n++) {
			const candidate = String(n).padStart(6, '0');
			if (totp.validate({ token: candidate, window: 2 }) === null) wrong.push(candidate);
		}

		// One alone first: a limiter that refused everything would pass the count below.
		const [alone, ...burst] = wrong;
		const first = await post('revokeOtherSessions', here, { [REAUTH_FIELDS.code]: alone });
		expect(first.data?.sessionsError).toBe(m.mfa_verify_error_invalid_code());

		const results = await Promise.all(
			burst.map((code) => post('revokeOtherSessions', here, { [REAUTH_FIELDS.code]: code }))
		);

		const judged = results.filter(
			(result) => result.data?.sessionsError === m.mfa_verify_error_invalid_code()
		).length;
		const limited = results.filter(
			(result) => result.data?.sessionsError === m.settings_error_reauth_too_many()
		).length;
		expect(judged).toBeLessThanOrEqual(4);
		expect(judged + limited).toBe(14);
	});
});
