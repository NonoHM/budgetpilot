import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// A failed sign-in's row is written a second after the refusal (timing, `securityEvents.ts`).
vi.setConfig({ testTimeout: 30_000 });
const waitForRow = { timeout: 5_000, interval: 100 };
import * as OTPAuth from 'otpauth';
import type { Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { createSession, hashPassword, readSessionUser, SESSION_COOKIE } from '$lib/server/auth';
import {
	encryptTotpSecret,
	generateRecoveryCodes,
	generateTotpSecretBase32,
	hashRecoveryCode
} from './totp';
import { prisma } from '$lib/server/db';
import { temporaryPasswordEndsAt } from '$lib/server/auth/temporaryPassword';
import { readSecurityActivity } from './securityEvents';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1192 C1 against a real engine: every door that changes how an account signs in, or signs it in,
 * leaves exactly one row of the member's own security activity, through the REAL route action, and
 * the settings page reads back only the caller's rows. A unit spec's fake would decide what a write
 * inside a transaction does, so every assertion here reads the table itself.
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

const PASSWORD = 'security-events-smoke-password';
const NEW_PASSWORD = 'security-events-smoke-new-password';
const created: string[] = [];

// One /56 per call, under a prefix drawn per run: the limiter keeps an address's failures for 15
// minutes, so a run reusing the last run's addresses would be refused before any credential is read.
const RUN = Math.floor(Math.random() * 0xffff).toString(16);
let addressCounter = 0;
function freshAddress(): string {
	addressCounter += 1;
	return `2001:db8:${RUN}:${(addressCounter % 256).toString(16)}00::1`;
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

async function seedAccount(
	tag: string,
	options: { totpSecret?: string; role?: 'ADMIN'; forcePasswordChange?: boolean } = {}
) {
	const user = await prisma.user.create({
		data: {
			email: `security-events-${tag}-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: await hashPassword(PASSWORD),
			...(options.totpSecret
				? { totpEnabled: true, totpSecretEncrypted: encryptTotpSecret(options.totpSecret) }
				: {}),
			...(options.role ? { role: options.role } : {}),
			...(options.forcePasswordChange && {
				forcePasswordChange: true,
				temporaryPasswordExpiresAt: temporaryPasswordEndsAt(24)
			})
		},
		select: { id: true, email: true }
	});
	created.push(user.id);
	return user;
}

/** A session row through the real write path. Leaves its own `sign_in` row, which tests count. */
async function mintSession(userId: string): Promise<string> {
	let token = '';
	const cookies = {
		set: (name: string, value: string) => {
			if (name === SESSION_COOKIE) token = value;
		},
		get: () => undefined
	} as unknown as Cookies;
	await createSession(userId, cookies, null);
	return token;
}

async function kinds(userId: string): Promise<string[]> {
	const rows = await prisma.securityEvent.findMany({
		where: { userId },
		orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
		select: { kind: true }
	});
	return rows.map((row) => row.kind);
}

/** Every cookie the action sets is kept, so a challenge cookie reaches the next step. */
function cookieJar(token = '') {
	const held = new Map<string, string>(token ? [[SESSION_COOKIE, token]] : []);
	const cookies = {
		get: (name: string) => held.get(name),
		set: (name: string, value: string) => void held.set(name, value),
		delete: (name: string) => void held.delete(name),
		getAll: () => [...held].map(([name, value]) => ({ name, value }))
	} as unknown as Cookies;
	return { cookies, token: () => held.get(SESSION_COOKIE) ?? '' };
}

/** Runs a route action as the browser holding `jar`; a thrown redirect is an answer, not a failure. */
type From = { ip: string; userAgent?: string; forwardedFor?: string };

async function run(
	module: Promise<{ actions: Record<string, unknown> }>,
	action: string,
	jar: ReturnType<typeof cookieJar>,
	fields: Record<string, string>,
	path = '/settings',
	from: From = { ip: freshAddress() }
): Promise<{ status?: number; redirected?: boolean } & Record<string, unknown>> {
	const { actions } = await module;
	const call = actions[action] as (event: unknown) => Promise<unknown>;
	const formData = new FormData();
	for (const [key, value] of Object.entries(fields)) formData.set(key, value);
	const token = jar.token();
	try {
		return (await call(
			requestEvent({
				cookies: jar.cookies,
				getClientAddress: () => from.ip,
				request: new Request(`http://localhost${path}`, {
					method: 'POST',
					body: formData,
					headers: {
						...(from.userAgent && { 'user-agent': from.userAgent }),
						...(from.forwardedFor && { 'x-forwarded-for': from.forwardedFor })
					}
				}),
				locals: { user: token ? await readSessionUser(token) : null },
				setHeaders: () => {},
				url: new URL(`http://localhost${path}`)
			})
		)) as { status?: number } & Record<string, unknown>;
	} catch (thrown) {
		if (thrown && typeof thrown === 'object' && 'location' in thrown) return { redirected: true };
		throw thrown;
	}
}

const settings = () => import('../../../routes/settings/+page.server');
const login = () => import('../../../routes/login/+page.server');
const verifyTotp = () => import('../../../routes/login/verify-totp/+page.server');
const admin = () => import('../../../routes/admin/+page.server');
const forceChange = () => import('../../../routes/force-password-change/+page.server');

describe('sign-in', () => {
	it('a right password writes one sign_in row', async () => {
		const a = await seedAccount('login-ok');
		await run(login(), 'default', cookieJar(), { email: a.email, password: PASSWORD }, '/login');
		expect(await kinds(a.id)).toEqual(['sign_in']);
	});

	// Not awaited by the response (timing, design note), so the row is waited for.
	it('a wrong password writes one sign_in_failed row', async () => {
		const a = await seedAccount('login-wrong');
		await run(
			login(),
			'default',
			cookieJar(),
			{ email: a.email, password: 'not-it-at-all' },
			'/login'
		);
		await vi.waitFor(async () => expect(await kinds(a.id)).toEqual(['sign_in_failed']), waitForRow);
	});

	it('consecutive failures coalesce into one row whose count says how many', async () => {
		const a = await seedAccount('login-flood');
		for (let i = 0; i < 3; i += 1) {
			await run(
				login(),
				'default',
				cookieJar(),
				{ email: a.email, password: `wrong-${i}` },
				'/login'
			);
			await vi.waitFor(async () => {
				const row = await prisma.securityEvent.findFirst({ where: { userId: a.id } });
				expect(row?.count).toBe(i + 1);
			}, waitForRow);
		}
		expect(await kinds(a.id)).toEqual(['sign_in_failed']);
	});

	it('a failure after a sign-in starts a new row, so a sign-in is never folded into a failure run', async () => {
		const a = await seedAccount('login-break');
		await run(login(), 'default', cookieJar(), { email: a.email, password: 'wrong-a' }, '/login');
		await vi.waitFor(async () => expect(await kinds(a.id)).toEqual(['sign_in_failed']), waitForRow);
		await run(login(), 'default', cookieJar(), { email: a.email, password: PASSWORD }, '/login');
		await run(login(), 'default', cookieJar(), { email: a.email, password: 'wrong-b' }, '/login');
		await vi.waitFor(
			async () =>
				expect(await kinds(a.id)).toEqual(['sign_in_failed', 'sign_in', 'sign_in_failed']),
			waitForRow
		);
	});

	it('an unknown address writes no row for anyone', async () => {
		const before = await prisma.securityEvent.count();
		const result = await run(
			login(),
			'default',
			cookieJar(),
			{ email: `nobody-${crypto.randomUUID()}@budgetpilot.invalid`, password: 'whatever-x' },
			'/login'
		);
		expect(result.status).toBe(400);
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		expect(await prisma.securityEvent.count()).toBe(before);
	});

	it('a recovery code at the second step writes recovery_code_used, then sign_in', async () => {
		const a = await seedAccount('recovery', { totpSecret: generateTotpSecretBase32() });
		const [code] = generateRecoveryCodes(1);
		await prisma.recoveryCode.create({
			data: { userId: a.id, codeHash: await hashRecoveryCode(code) }
		});
		const jar = cookieJar();
		const first = await run(
			login(),
			'default',
			jar,
			{ email: a.email, password: PASSWORD },
			'/login'
		);
		expect(first.redirected).toBe(true);
		expect(await kinds(a.id)).toEqual([]);
		const second = await run(verifyTotp(), 'default', jar, { code }, '/login/verify-totp');
		expect(second.redirected).toBe(true);
		expect(await kinds(a.id)).toEqual(['recovery_code_used', 'sign_in']);
	});
});

describe('the second step', () => {
	// The contradiction pass: a wrong code after a right password says the password leaked, so it is
	// its own kind and is never folded into a run of wrong passwords; alternating the two kinds still
	// folds each kind into one row (security review), so it cannot flood the page either.
	it('a wrong code is its own second_factor_failed row, and the wrong passwords around it fold into one', async () => {
		const a = await seedAccount('wrong-code', { totpSecret: generateTotpSecretBase32() });
		await run(login(), 'default', cookieJar(), { email: a.email, password: 'wrong-1' }, '/login');
		await vi.waitFor(async () => expect(await kinds(a.id)).toEqual(['sign_in_failed']), waitForRow);
		const jar = cookieJar();
		await run(login(), 'default', jar, { email: a.email, password: PASSWORD }, '/login');
		await run(verifyTotp(), 'default', jar, { code: '000000' }, '/login/verify-totp');
		await vi.waitFor(
			async () => expect(await kinds(a.id)).toEqual(['sign_in_failed', 'second_factor_failed']),
			waitForRow
		);
		await run(login(), 'default', cookieJar(), { email: a.email, password: 'wrong-2' }, '/login');
		await vi.waitFor(
			async () =>
				expect(
					await prisma.securityEvent.findMany({
						where: { userId: a.id },
						orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
						select: { kind: true, count: true }
					})
				).toEqual([
					{ kind: 'sign_in_failed', count: 2 },
					{ kind: 'second_factor_failed', count: 1 }
				]),
			waitForRow
		);
	});
});

describe('changes to how the account signs in', () => {
	it('changePassword writes password_changed', async () => {
		const a = await seedAccount('password');
		const jar = cookieJar(await mintSession(a.id));
		await run(settings(), 'changePassword', jar, {
			currentPassword: PASSWORD,
			newPassword: NEW_PASSWORD,
			confirmPassword: NEW_PASSWORD
		});
		expect(await kinds(a.id)).toEqual(['sign_in', 'password_changed']);
	});

	it('the forced change after an admin reset writes password_changed', async () => {
		const a = await seedAccount('forced', { forcePasswordChange: true });
		const jar = cookieJar(await mintSession(a.id));
		await run(
			forceChange(),
			'default',
			jar,
			{ newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD },
			'/force-password-change'
		);
		expect(await kinds(a.id)).toEqual(['sign_in', 'password_changed']);
	});

	it("an admin reset writes password_reset_by_admin on the TARGET, and nothing on the admin's", async () => {
		const boss = await seedAccount('admin', { role: 'ADMIN' });
		const target = await seedAccount('target');
		const jar = cookieJar(await mintSession(boss.id));
		await run(
			admin(),
			'resetPassword',
			jar,
			{ targetUserId: target.id, currentPassword: PASSWORD },
			'/admin'
		);
		expect(await kinds(target.id)).toEqual(['password_reset_by_admin']);
		expect(await kinds(boss.id)).toEqual(['sign_in']);
	});

	it('enabling then disabling two-factor writes two_factor_enabled then two_factor_disabled', async () => {
		const a = await seedAccount('totp');
		const jar = cookieJar(await mintSession(a.id));
		const secret = generateTotpSecretBase32();
		const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
		const enabled = await run(settings(), 'confirmTotpSetup', jar, {
			secretBase32: secret,
			currentPassword: PASSWORD,
			code: totp.generate()
		});
		expect(enabled.totpEnableSuccess).toBe(true);
		// The enrolment spent this step (#818): the next step's code is still inside the window.
		const disabled = await run(settings(), 'disableTotp', jar, {
			currentPassword: PASSWORD,
			code: totp.generate({ timestamp: Date.now() + 30_000 })
		});
		expect(disabled.totpDisableSuccess).toEqual(expect.any(String));
		expect(await kinds(a.id)).toEqual(['sign_in', 'two_factor_enabled', 'two_factor_disabled']);
	});

	it('revokeSession writes session_ended, revokeOtherSessions writes other_sessions_ended', async () => {
		const a = await seedAccount('sessions');
		const jar = cookieJar(await mintSession(a.id));
		await mintSession(a.id);
		await mintSession(a.id);
		const other = await prisma.session.findFirstOrThrow({
			where: { userId: a.id, id: { not: (await readSessionUser(jar.token()))!.sessionId } },
			select: { id: true }
		});
		const one = await run(settings(), 'revokeSession', jar, {
			sessionId: other.id,
			currentPassword: PASSWORD
		});
		expect(one.sessionsSuccess).toEqual(expect.any(String));
		const all = await run(settings(), 'revokeOtherSessions', jar, { currentPassword: PASSWORD });
		expect(all.sessionsSuccess).toEqual(expect.any(String));
		expect((await kinds(a.id)).slice(3)).toEqual(['session_ended', 'other_sessions_ended']);
	});
});

describe('a door that ended nothing writes nothing', () => {
	it('revoking an already-ended session, or others when there are none, writes no row', async () => {
		const a = await seedAccount('nothing-ended');
		const jar = cookieJar(await mintSession(a.id));
		await mintSession(a.id);
		const other = await prisma.session.findFirstOrThrow({
			where: { userId: a.id, id: { not: (await readSessionUser(jar.token()))!.sessionId } },
			select: { id: true }
		});
		await prisma.session.update({ where: { id: other.id }, data: { revokedAt: new Date() } });
		await run(settings(), 'revokeSession', jar, { sessionId: other.id, currentPassword: PASSWORD });
		await run(settings(), 'revokeOtherSessions', jar, { currentPassword: PASSWORD });
		expect(await kinds(a.id)).toEqual(['sign_in', 'sign_in']);
	});
});

describe('the settings page reads back the caller only, and only within retention', () => {
	it("another member's rows are never in the caller's list", async () => {
		const a = await seedAccount('reader-a');
		const b = await seedAccount('reader-b');
		const tokenA = await mintSession(a.id);
		await mintSession(b.id);
		const { load } = await settings();
		const data = (await (load as (event: unknown) => Promise<Record<string, unknown>>)(
			requestEvent({
				cookies: cookieJar(tokenA).cookies,
				locals: { user: await readSessionUser(tokenA) },
				url: new URL('http://localhost/settings')
			})
		)) as { securityActivity: { kind: string; count: number }[] };
		expect(data.securityActivity.map((row) => row.kind)).toEqual(['sign_in']);
	});

	it('a row older than the retention is deleted by the next write and never read', async () => {
		const a = await seedAccount('retention');
		const old = new Date(Date.now() - 181 * 24 * 60 * 60 * 1000);
		const kept = new Date(Date.now() - 179 * 24 * 60 * 60 * 1000);
		await prisma.securityEvent.create({
			data: { userId: a.id, kind: 'sign_in', occurredAt: old }
		});
		await prisma.securityEvent.create({
			data: { userId: a.id, kind: 'password_changed', occurredAt: kept }
		});
		await mintSession(a.id);
		expect(await kinds(a.id)).toEqual(['password_changed', 'sign_in']);
	});
});

/**
 * #1642: each row says which device and which network its own request came from, coarse on purpose.
 * Driven through every door, because a door that forgets to pass its request leaves a row that looks
 * exactly like one written before the columns existed.
 */
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';
const IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';

// The host part is drawn per call, for the limiter (see `freshAddress`); the network part is what is read.
const hostIn = (network: string) => `${network}.${1 + Math.floor(Math.random() * 254)}`;
const laptop = () => ({ ip: hostIn('203.0.113'), userAgent: FIREFOX });
const phone = () => ({ ip: hostIn('198.51.100'), userAgent: IPHONE });
/** No user agent, through a proxy that is not declared: read, and nothing in it is recognised. */
const unrecognised = () => ({ ip: hostIn('172.18.0'), forwardedFor: '203.0.113.57' });
const LAPTOP = { browser: 'firefox', os: 'linux', network: '203.0.113.0/24', originVaries: false };
const PHONE = { browser: 'safari', os: 'ios', network: '198.51.100.0/24', originVaries: false };
/** No origin was kept: `originVaries` is null, not false. */
const NOTHING = { browser: null, os: null, network: null, originVaries: null };

async function origins(userId: string) {
	const rows = await prisma.securityEvent.findMany({
		where: { userId },
		orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }]
	});
	return rows.map(({ kind, browser, os, network, originVaries }) => ({
		kind,
		browser,
		os,
		network,
		originVaries
	}));
}

/** The rows after the `sign_in` that `mintSession` left, which has no request behind it. */
const afterSignIn = async (userId: string) => (await origins(userId)).slice(1);

const wrongPassword = (email: string, from: From) =>
	run(login(), 'default', cookieJar(), { email, password: 'not-it' }, '/login', from);

describe('where each row came from', () => {
	it('a sign-in keeps the coarse device and network, and neither the address nor the user agent', async () => {
		const a = await seedAccount('origin-login');
		const from = laptop();
		await run(
			login(),
			'default',
			cookieJar(),
			{ email: a.email, password: PASSWORD },
			'/login',
			from
		);
		expect(await origins(a.id)).toEqual([{ kind: 'sign_in', ...LAPTOP }]);
		const stored = JSON.stringify([
			await prisma.securityEvent.findMany({ where: { userId: a.id } }),
			await prisma.session.findMany({ where: { userId: a.id } })
		]);
		expect(stored).toContain('203.0.113.0/24');
		expect(stored).not.toContain(from.ip);
		expect(stored).not.toContain('Gecko');
		// #1640: a session keeps no address, coarse or not.
		expect(
			JSON.stringify(await prisma.session.findMany({ where: { userId: a.id } }))
		).not.toContain('203.0.113');
	});

	it('an IPv6 sign-in keeps the first 48 bits', async () => {
		const a = await seedAccount('origin-v6');
		await run(login(), 'default', cookieJar(), { email: a.email, password: PASSWORD }, '/login', {
			ip: `2001:db8:abc:${RUN}::7`,
			userAgent: IPHONE
		});
		expect(await origins(a.id)).toEqual([
			{ kind: 'sign_in', ...PHONE, network: '2001:db8:abc::/48' }
		]);
	});

	it('a wrong code, a recovery code and the sign-in it opens each carry their own request', async () => {
		const a = await seedAccount('origin-second', { totpSecret: generateTotpSecretBase32() });
		const [code] = generateRecoveryCodes(1);
		await prisma.recoveryCode.create({
			data: { userId: a.id, codeHash: await hashRecoveryCode(code) }
		});
		const jar = cookieJar();
		const path = '/login/verify-totp';
		await run(login(), 'default', jar, { email: a.email, password: PASSWORD }, '/login', laptop());
		await run(verifyTotp(), 'default', jar, { code: '000000' }, path, laptop());
		await vi.waitFor(
			async () =>
				expect(await origins(a.id)).toEqual([{ kind: 'second_factor_failed', ...LAPTOP }]),
			waitForRow
		);
		await run(verifyTotp(), 'default', jar, { code }, path, phone());
		expect(await afterSignIn(a.id)).toEqual([
			{ kind: 'recovery_code_used', ...PHONE },
			{ kind: 'sign_in', ...PHONE }
		]);
	});

	it('a password change, by choice and forced', async () => {
		const a = await seedAccount('origin-password');
		await run(
			settings(),
			'changePassword',
			cookieJar(await mintSession(a.id)),
			{ currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD },
			'/settings',
			laptop()
		);
		expect(await afterSignIn(a.id)).toEqual([{ kind: 'password_changed', ...LAPTOP }]);

		const b = await seedAccount('origin-forced', { forcePasswordChange: true });
		await run(
			forceChange(),
			'default',
			cookieJar(await mintSession(b.id)),
			{ newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD },
			'/force-password-change',
			phone()
		);
		expect(await afterSignIn(b.id)).toEqual([{ kind: 'password_changed', ...PHONE }]);
	});

	it('two-factor turned on, then off with a recovery code', async () => {
		const a = await seedAccount('origin-totp');
		const jar = cookieJar(await mintSession(a.id));
		const secret = generateTotpSecretBase32();
		const enabled = await run(
			settings(),
			'confirmTotpSetup',
			jar,
			{
				secretBase32: secret,
				currentPassword: PASSWORD,
				code: new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate()
			},
			'/settings',
			laptop()
		);
		const [code] = enabled.recoveryCodes as string[];
		await run(
			settings(),
			'disableTotp',
			jar,
			{ currentPassword: PASSWORD, code },
			'/settings',
			phone()
		);
		expect(await afterSignIn(a.id)).toEqual([
			{ kind: 'two_factor_enabled', ...LAPTOP },
			{ kind: 'recovery_code_used', ...PHONE },
			{ kind: 'two_factor_disabled', ...PHONE }
		]);
	});

	it('one session ended, then the others', async () => {
		const a = await seedAccount('origin-sessions');
		const jar = cookieJar(await mintSession(a.id));
		await mintSession(a.id);
		await mintSession(a.id);
		const other = await prisma.session.findFirstOrThrow({
			where: { userId: a.id, id: { not: (await readSessionUser(jar.token()))!.sessionId } },
			select: { id: true }
		});
		const password = { currentPassword: PASSWORD };
		await run(
			settings(),
			'revokeSession',
			jar,
			{ sessionId: other.id, ...password },
			'/settings',
			laptop()
		);
		await run(settings(), 'revokeOtherSessions', jar, password, '/settings', phone());
		expect((await origins(a.id)).slice(3)).toEqual([
			{ kind: 'session_ended', ...LAPTOP },
			{ kind: 'other_sessions_ended', ...PHONE }
		]);
	});

	// The request is the administrator's: their device and network are not the member's to read.
	it("an admin reset tells the member nothing about the administrator's device or network", async () => {
		const boss = await seedAccount('origin-admin', { role: 'ADMIN' });
		const target = await seedAccount('origin-target');
		await run(
			admin(),
			'resetPassword',
			cookieJar(await mintSession(boss.id)),
			{ targetUserId: target.id, currentPassword: PASSWORD },
			'/admin',
			laptop()
		);
		expect(await origins(target.id)).toEqual([{ kind: 'password_reset_by_admin', ...NOTHING }]);
	});
});

describe('where a run of failures came from', () => {
	async function failures(tag: string, attempts: From[]) {
		const a = await seedAccount(tag);
		for (const [i, from] of attempts.entries()) {
			await wrongPassword(a.email, from);
			await vi.waitFor(async () => {
				const row = await prisma.securityEvent.findFirst({ where: { userId: a.id } });
				expect(row?.count).toBe(i + 1);
			}, waitForRow);
		}
		return origins(a.id);
	}

	it('says nothing varies while every attempt has the same device and network', async () => {
		expect(await failures('run-same', [laptop(), laptop()])).toEqual([
			{ kind: 'sign_in_failed', ...LAPTOP }
		]);
	});

	// Still one row: a row per origin would let whoever rotates addresses flood the page (#1192).
	it('keeps the first attempt and says another network was used, even after the first returns', async () => {
		const elsewhere = { ip: hostIn('198.51.100'), userAgent: FIREFOX };
		expect(await failures('run-network', [laptop(), elsewhere, laptop()])).toEqual([
			{ kind: 'sign_in_failed', ...LAPTOP, originVaries: true }
		]);
	});

	// One case per half of the device label, so neither comparison can be dropped alone.
	it.each([
		['browser', FIREFOX.replace('Firefox/146.0', 'Chrome/161.0.0.0')],
		['system', FIREFOX.replace('X11; Linux x86_64', 'Windows NT 10.0')]
	])('says another %s was used on the same network', async (half, userAgent) => {
		expect(
			await failures(`run-${half}`, [laptop(), { ip: hostIn('203.0.113'), userAgent }])
		).toEqual([{ kind: 'sign_in_failed', ...LAPTOP, originVaries: true }]);
	});

	// Not the case below: this origin was read, and it says that nothing was recognised.
	it('says others came from elsewhere when nothing was recognised of the first attempt', async () => {
		expect(await failures('run-unrecognised', [unrecognised(), laptop()])).toEqual([
			{ kind: 'sign_in_failed', ...NOTHING, originVaries: true }
		]);
	});

	// A run opened before the columns existed: nothing is known of its first attempt to compare with.
	it('claims no difference from a first attempt that recorded nothing', async () => {
		const a = await seedAccount('run-before-1642');
		await prisma.securityEvent.create({
			data: { userId: a.id, kind: 'sign_in_failed', occurredAt: new Date(Date.now() - 60_000) }
		});
		await wrongPassword(a.email, laptop());
		await vi.waitFor(async () => {
			const row = await prisma.securityEvent.findFirst({ where: { userId: a.id } });
			expect(row?.count).toBe(2);
		}, waitForRow);
		expect(await origins(a.id)).toEqual([{ kind: 'sign_in_failed', ...NOTHING }]);
	});
});

describe('what the settings page is handed', () => {
	it('gives an origin of which nothing was recognised, rather than none', async () => {
		const a = await seedAccount('origin-unrecognised');
		await run(
			login(),
			'default',
			cookieJar(),
			{ email: a.email, password: PASSWORD },
			'/login',
			unrecognised()
		);
		const rows = await readSecurityActivity(a.id);
		expect(rows[0]).toMatchObject({
			kind: 'sign_in',
			origin: { browser: null, os: null, network: null },
			originVaries: false
		});
	});

	it('gives the origin of a row that has one, and null for one that has none', async () => {
		const a = await seedAccount('origin-read');
		const occurredAt = new Date(Date.now() - 60_000);
		await prisma.securityEvent.create({
			data: { userId: a.id, kind: 'password_changed', occurredAt }
		});
		await run(
			login(),
			'default',
			cookieJar(),
			{ email: a.email, password: PASSWORD },
			'/login',
			laptop()
		);
		const rows = await readSecurityActivity(a.id);
		expect(rows).toEqual([
			{
				id: expect.any(String),
				kind: 'sign_in',
				occurredAt: expect.any(Date),
				count: 1,
				origin: { browser: 'firefox', os: 'linux', network: '203.0.113.0/24' },
				originVaries: false
			},
			{
				id: expect.any(String),
				kind: 'password_changed',
				occurredAt,
				count: 1,
				origin: null,
				originVaries: false
			}
		]);
	});
});
