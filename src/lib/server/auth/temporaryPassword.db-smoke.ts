import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRedirect, type Cookies } from '@sveltejs/kit';
import * as OTPAuth from 'otpauth';
import { env } from '$env/dynamic/private';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import * as m from '$lib/paraglide/messages';
import {
	createSession,
	hashPassword,
	liveSessionWhere,
	readSessionUser,
	SESSION_COOKIE,
	verifyPassword
} from '$lib/server/auth';
import { MFA_PENDING_COOKIE } from '$lib/server/auth/mfaChallenge';
import {
	encryptTotpSecret,
	generateTotpSecretBase32,
	hashRecoveryCode
} from '$lib/server/auth/totp';
import { prisma } from '$lib/server/db';
import { holdStoredSettings } from '$lib/server/env/instanceSettings';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1429 against a real engine: how long a temporary password opens an account. Every step is the real
 * route action, from the administrator's reset to the password chosen, and time passes by moving the
 * clock, never by writing the column. The first test is the calibration: inside its life it signs in.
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

const PASSWORD = 'temporary-password-smoke-old';
const CHOSEN = 'temporary-password-smoke-chosen';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const created: string[] = [];
let admin: string;
let start: number;

/** A network of its own per call, so that no limiter of an earlier call or run answers. */
const freshAddress = () => {
	const id = crypto.randomUUID();
	return `2001:${id.slice(9, 13)}:${id.slice(14, 18)}:${id.slice(19, 23)}::1`;
};

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
});
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	start = Date.now();
	admin = (await seed({ role: 'ADMIN' })).id;
});
afterEach(() => {
	vi.useRealTimers();
	holdStoredSettings([]);
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

const after = (ms: number) => vi.setSystemTime(start + ms);

interface Account {
	id: string;
	email: string;
	secret: string;
}

async function seed(options: { role?: 'ADMIN'; totp?: boolean } = {}): Promise<Account> {
	const secret = generateTotpSecretBase32();
	const { id, email } = await prisma.user.create({
		data: {
			email: `temporary-password-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: await hashPassword(PASSWORD),
			role: options.role ?? 'USER',
			...(options.totp && { totpEnabled: true, totpSecretEncrypted: encryptTotpSecret(secret) })
		}
	});
	created.push(id);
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

interface Answer {
	status?: number;
	location?: string;
	error?: string;
	temporaryPassword?: unknown;
}

async function post(
	route: { actions: Record<string, unknown> },
	action: string,
	browser: Jar,
	fields: Record<string, string>,
	user: object | null = null
): Promise<Answer> {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	try {
		const answer = (await (route.actions[action] as (event: unknown) => Promise<unknown>)(
			requestEvent({
				cookies: browser.cookies,
				getClientAddress: freshAddress,
				request: new Request('http://localhost/', { method: 'POST', body }),
				locals: { user }
			})
		)) as { status?: number; data?: object };
		return { ...answer, ...answer?.data };
	} catch (thrown) {
		if (!isRedirect(thrown)) throw thrown;
		return { location: thrown.location };
	}
}

/** An administrator resets the account; answers the password shown to them. */
async function reset(target: Account): Promise<string> {
	const browser = jar();
	await createSession(admin, browser.cookies, null);
	const answer = await post(
		await import('../../../routes/admin/+page.server'),
		'resetPassword',
		browser,
		{ targetUserId: target.id, [REAUTH_FIELDS.password]: PASSWORD },
		await readSessionUser(browser.value(SESSION_COOKIE))
	);
	expect(answer.temporaryPassword, 'the reset landed').toBeTypeOf('string');
	return answer.temporaryPassword as string;
}

async function signIn(target: Account, password: string, browser = jar()) {
	const route = await import('../../../routes/login/+page.server');
	const answer = await post(route, 'default', browser, { email: target.email, password });
	return { browser, answer };
}

async function code(browser: Jar, value: string) {
	const route = await import('../../../routes/login/verify-totp/+page.server');
	return post(route, 'default', browser, { code: value });
}

async function choose(browser: Jar, password = CHOSEN, user?: object | null) {
	const route = await import('../../../routes/force-password-change/+page.server');
	return post(
		route,
		'default',
		browser,
		{ newPassword: password, confirmPassword: password },
		user ?? (await userOf(browser))
	);
}

const userOf = (browser: Jar) => readSessionUser(browser.value(SESSION_COOKIE));
const liveSessions = (userId: string) =>
	prisma.session.count({ where: { userId, ...liveSessionWhere(new Date()) } });
const currentCode = ({ secret }: Account) =>
	new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate({
		timestamp: Date.now()
	});

const ENDED = { status: 400, error: m.login_error_temporary_password_ended() };
const WRONG = { status: 400, error: m.login_error_invalid_credentials() };

describe('a temporary password', () => {
	it('signs in until its 24 hours are over, and not at that moment', async () => {
		const [early, late] = [await seed(), await seed()];
		const [first, second] = [await reset(early), await reset(late)];
		after(24 * HOUR - MINUTE);
		expect((await signIn(early, first)).answer).toEqual({ location: '/' });
		const { temporaryPasswordExpiresAt } = await prisma.user.findUniqueOrThrow({
			where: { id: late.id }
		});
		vi.setSystemTime(temporaryPasswordExpiresAt!);
		const { answer, browser } = await signIn(late, second);
		expect(answer).toMatchObject(ENDED);
		expect(browser.value(SESSION_COOKIE)).toBeUndefined();
		expect(await liveSessions(late.id)).toBe(0);
	});

	it('lasts as long as the administrator stored', async () => {
		const target = await seed();
		holdStoredSettings([{ name: 'BP_TEMPORARY_PASSWORD_HOURS', value: '1' }]);
		const password = await reset(target);
		after(HOUR + MINUTE);
		expect((await signIn(target, password)).answer).toMatchObject(ENDED);
	});

	it('says so only to whoever has the right one', async () => {
		const target = await seed();
		await reset(target);
		after(25 * HOUR);
		expect((await signIn(target, 'not-the-password-at-all')).answer).toMatchObject(WRONG);
		expect((await signIn(target, PASSWORD)).answer).toMatchObject(WRONG);
	});

	it('opens nothing when it was given before its end was kept', async () => {
		const target = await seed();
		const password = await reset(target);
		await prisma.user.update({
			where: { id: target.id },
			data: { temporaryPasswordExpiresAt: null }
		});
		expect((await signIn(target, password)).answer).toMatchObject(ENDED);
	});

	it('sent again at once, signs in again and leaves one session', async () => {
		const target = await seed();
		const password = await reset(target);
		const first = await signIn(target, password);
		after(MINUTE);
		const second = await signIn(target, password);
		expect(second.answer).toEqual({ location: '/' });
		expect(await userOf(first.browser)).toBeNull();
		expect(await userOf(second.browser)).toMatchObject({ id: target.id });
		// The second one did not give it more time.
		after(2 * MINUTE + 1000);
		expect((await signIn(target, password)).answer).toMatchObject(ENDED);
		// Whoever signed in is not put out by a refused attempt.
		expect(await userOf(second.browser)).toMatchObject({ id: target.id });
	});

	it('opening several sessions at the same moment, leaves one', async () => {
		const target = await seed();
		await reset(target);
		// Past the password step, whose limiter lets few of them through at once.
		await Promise.all(
			Array.from({ length: 6 }, () => createSession(target.id, jar().cookies, null))
		);
		expect(await liveSessions(target.id)).toBe(1);
	});

	it('is replaced by a second reset, which ends what it had opened', async () => {
		const target = await seed();
		const first = await reset(target);
		const held = await signIn(target, first);
		const arrived = await userOf(held.browser);
		after(MINUTE);
		const second = await reset(target);
		// Sent before the reset and read after it: the request was let in, its change is not.
		expect(await choose(held.browser, CHOSEN, arrived)).toEqual({ location: '/login' });
		expect((await signIn(target, first)).answer).toMatchObject(WRONG);
		after(23 * HOUR);
		expect((await signIn(target, second)).answer).toEqual({ location: '/' });
	});

	it('signing in while a reset replaces it, never leaves a session behind', async () => {
		const targets = await Promise.all(Array.from({ length: 5 }, () => seed()));
		for (const target of targets) {
			const password = await reset(target);
			await Promise.all([signIn(target, password), reset(target)]);
			expect(await liveSessions(target.id)).toBe(0);
		}
	});
});

describe('the session it opens', () => {
	it('ends after an hour, whatever its use, and is not called inactive', async () => {
		const target = await seed();
		const { browser } = await signIn(target, await reset(target));
		after(58 * MINUTE);
		expect(await userOf(browser)).toMatchObject({ forcePasswordChange: true });
		const arrived = await userOf(browser);
		after(HOUR + MINUTE);
		expect(await userOf(browser)).toBeNull();
		expect(await choose(browser, CHOSEN, arrived)).toEqual({ location: '/login' });
		const { load } = await import('../../../routes/login/+page.server');
		expect(await load(requestEvent({ cookies: browser.cookies }) as never)).toMatchObject({
			signedOutIdle: false
		});
	});

	// Below 12 hours of inactivity allowed, a use is recorded before the hour is over.
	it('is not prolonged by a use, however often one is recorded', async () => {
		holdStoredSettings([{ name: 'BP_SESSION_IDLE_TIMEOUT_HOURS', value: '1' }]);
		const target = await seed();
		const { browser } = await signIn(target, await reset(target));
		after(58 * MINUTE);
		expect(await userOf(browser)).toMatchObject({ forcePasswordChange: true });
		after(HOUR + MINUTE);
		expect(await userOf(browser)).toBeNull();
	});

	it('gets an ordinary life once the password is chosen, and the old one is over', async () => {
		const target = await seed();
		const password = await reset(target);
		const { browser } = await signIn(target, password);
		expect(await choose(browser)).toEqual({ location: '/' });
		const row = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
		expect([row.forcePasswordChange, row.temporaryPasswordExpiresAt]).toEqual([false, null]);
		expect(await verifyPassword(CHOSEN, row.passwordHash)).toBe(true);
		expect((await signIn(target, password)).answer).toMatchObject(WRONG);
		after(3 * HOUR);
		expect(await userOf(browser)).toMatchObject({ id: target.id });
	});
});

describe('with two-factor authentication', () => {
	it('the code is still asked, and is what uses the password up', async () => {
		const target = await seed({ totp: true });
		const password = await reset(target);
		const { answer, browser } = await signIn(target, password);
		expect(answer.location).toMatch(/^\/login\/verify-totp/);
		expect(await liveSessions(target.id)).toBe(0);
		after(4 * MINUTE);
		expect(await code(browser, currentCode(target))).toEqual({ location: '/' });
		after(7 * MINUTE);
		const late = await signIn(target, password);
		expect(late.answer).toMatchObject(ENDED);
		expect(late.browser.value(MFA_PENDING_COOKIE)).toBeUndefined();
	});

	it('ended between the two steps, it opens nothing and spends no recovery code', async () => {
		const target = await seed({ totp: true });
		const recovery = 'ABCDE-12345';
		await prisma.recoveryCode.create({
			data: { userId: target.id, codeHash: await hashRecoveryCode(recovery) }
		});
		const password = await reset(target);
		after(24 * HOUR - 2 * MINUTE);
		const { browser } = await signIn(target, password);
		after(24 * HOUR + MINUTE);
		expect(await code(browser, recovery)).toMatchObject(ENDED);
		expect(await liveSessions(target.id)).toBe(0);
		expect(
			await prisma.recoveryCode.count({ where: { userId: target.id, usedAt: { not: null } } })
		).toBe(0);
		// The page still loads, or it would send to /login and nobody would read why.
		const { load } = await import('../../../routes/login/verify-totp/+page.server');
		expect(await load(requestEvent({ cookies: browser.cookies }) as never)).toEqual({});
	});
});

describe('an account with its own password', () => {
	it('keeps its other sessions when it signs in again', async () => {
		const target = await seed();
		const first = await signIn(target, PASSWORD);
		await signIn(target, PASSWORD);
		expect(await userOf(first.browser)).toMatchObject({ id: target.id });
		expect(await liveSessions(target.id)).toBe(2);
	});
});
