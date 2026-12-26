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
			...(options.forcePasswordChange ? { forcePasswordChange: true } : {})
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
async function run(
	module: Promise<{ actions: Record<string, unknown> }>,
	action: string,
	jar: ReturnType<typeof cookieJar>,
	fields: Record<string, string>,
	path = '/settings'
): Promise<{ status?: number; redirected?: boolean } & Record<string, unknown>> {
	const { actions } = await module;
	const call = actions[action] as (event: unknown) => Promise<unknown>;
	const formData = new FormData();
	for (const [key, value] of Object.entries(fields)) formData.set(key, value);
	const token = jar.token();
	try {
		return (await call({
			cookies: jar.cookies,
			getClientAddress: () => freshAddress(),
			request: new Request(`http://localhost${path}`, { method: 'POST', body: formData }),
			locals: { user: token ? await readSessionUser(token) : null },
			setHeaders: () => {},
			url: new URL(`http://localhost${path}`)
		})) as { status?: number } & Record<string, unknown>;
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
		const data = (await (load as (event: unknown) => Promise<Record<string, unknown>>)({
			cookies: cookieJar(tokenA).cookies,
			locals: { user: await readSessionUser(tokenA) },
			url: new URL('http://localhost/settings')
		})) as { securityActivity: { kind: string; count: number }[] };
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
