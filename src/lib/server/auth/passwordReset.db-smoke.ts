import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRedirect, type Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import * as m from '$lib/paraglide/messages';
import {
	createSession,
	hashPassword,
	SESSION_COOKIE,
	readSessionUser,
	verifyPassword
} from '$lib/server/auth';
import { MFA_PENDING_COOKIE } from '$lib/server/auth/mfaChallenge';
import { encryptTotpSecret, generateTotpSecretBase32 } from '$lib/server/auth/totp';
import { prisma } from '$lib/server/db';
import { holdStoredSettings } from '$lib/server/env/instanceSettings';
import { startSmtpServer, type SmtpServer } from '$lib/server/mail/smtpServer.testing';
import { requestEvent } from '$lib/testing/requestEvent';
import { UNCLAIMED } from './administrators';
import { resetPassword, signResetLink } from './passwordReset';

/**
 * #2029 against a real engine and a real SMTP socket: a forgotten password, from the address typed to
 * the password chosen. Every step is the real route action, and the token is read from the mail.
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

const OLD = 'password-reset-smoke-old';
const CHOSEN = 'password-reset-smoke-chosen';
const OTHER = 'password-reset-smoke-other';
const ORIGIN = 'https://budget.example.test';
const MINUTE = 60_000;
/** Longer than the wait before a mail leaves, for the tests that expect none. */
const QUIET_MS = 1600;
const created: string[] = [];
let smtp: SmtpServer;
let start: number;

const freshAddress = () => {
	const id = crypto.randomUUID();
	return `2001:${id.slice(9, 13)}:${id.slice(14, 18)}:${id.slice(19, 23)}::1`;
};

beforeAll(async () => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
	smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
});
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	start = Date.now();
	vi.stubEnv('ORIGIN', ORIGIN);
	vi.stubEnv('BP_SMTP_HOST', '127.0.0.1');
	vi.stubEnv('BP_SMTP_PORT', String(smtp.port));
	vi.stubEnv('BP_SMTP_SECURITY', 'off');
	vi.stubEnv('BP_SMTP_FROM', 'budget@budgetpilot.invalid');
	// The mail of a sign-in would land in the count of a later test (`securityNotice.db-smoke.ts`).
	vi.stubEnv('BP_SECURITY_MAIL', 'off');
	smtp.messages.length = 0;
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	holdStoredSettings([]);
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
	await smtp.close();
});

const after = (ms: number) => vi.setSystemTime(start + ms);

async function seed(data: Record<string, unknown> = {}) {
	const user = await prisma.user.create({
		data: {
			email: `password-reset-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: await hashPassword(OLD),
			...data
		}
	});
	created.push(user.id);
	return user;
}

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
	ended?: boolean;
	email?: string;
	sentTo?: string;
}

async function post(
	route: { actions: Record<string, unknown> },
	action: string,
	fields: Record<string, string>,
	{ browser = jar(), ip = freshAddress() } = {}
): Promise<Answer> {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	try {
		const answer = (await (route.actions[action] as (event: unknown) => Promise<unknown>)(
			requestEvent({
				cookies: browser.cookies,
				getClientAddress: () => ip,
				request: new Request('http://attacker.test/', { method: 'POST', body }),
				locals: { user: null }
			})
		)) as { status?: number; data?: object };
		return { ...answer, ...answer?.data };
	} catch (thrown) {
		if (!isRedirect(thrown)) throw thrown;
		return { location: thrown.location };
	}
}

const ask = async (email: string, ip?: string) =>
	post(await import('../../../routes/forgot-password/+page.server'), 'default', { email }, { ip });
const resetRoute = () => import('../../../routes/reset-password/+page.server');
const check = async (token: string) => post(await resetRoute(), 'check', { token });
const choose = async (token: string, newPassword = CHOSEN, confirmPassword = newPassword) =>
	post(await resetRoute(), 'reset', { token, newPassword, confirmPassword });
const signIn = async (email: string, password: string, browser = jar()) => ({
	...(await post(
		await import('../../../routes/login/+page.server'),
		'default',
		{ email, password },
		{ browser }
	)),
	browser
});

/** What a mail says, out of the encoding it travels in. */
const textOf = (message: string) =>
	Buffer.from(
		message
			.replace(/=\r?\n/g, '')
			.replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
		'latin1'
	).toString('utf8');
const quiet = () => new Promise((resolve) => setTimeout(resolve, QUIET_MS));

async function linkFor(email: string): Promise<string> {
	const before = smtp.messages.length;
	expect(await ask(email)).toEqual({ sentTo: email });
	await expect.poll(() => smtp.messages.length, { timeout: 5000 }).toBe(before + 1);
	const link = /https?:\/\/\S+/.exec(textOf(smtp.messages[before]))?.[0] ?? '';
	expect(link.startsWith(`${ORIGIN}/reset-password#`)).toBe(true);
	return link.slice(link.indexOf('#') + 1);
}

describe('a forgotten password', () => {
	it('is chosen again from the link, which then ends every other way in', async () => {
		const user = await seed();
		vi.stubEnv('BP_SECURITY_MAIL', 'on');
		const session = jar();
		await createSession(user.id, session.cookies, null);
		const token = await linkFor(user.email);

		// Looked at twice, as a mail filter does: nothing is spent.
		expect(await check(token)).toMatchObject({ email: user.email });
		expect(await check(token)).toMatchObject({ email: user.email });
		expect(await choose(token)).toEqual({ location: '/login?notice=password_reset' });

		const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
		expect(await verifyPassword(CHOSEN, stored.passwordHash)).toBe(true);
		expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
		expect(await readSessionUser(session.value(SESSION_COOKIE) ?? '')).toBeNull();
		expect((await signIn(user.email, OLD)).error).toBe(m.login_error_invalid_credentials());
		expect((await signIn(user.email, CHOSEN)).location).toBe('/');
		const kinds = await prisma.securityEvent.findMany({
			where: { userId: user.id, kind: 'password_reset_by_mail' }
		});
		expect(kinds).toHaveLength(1);
		expect(kinds[0].originVaries).toBe(false);

		// The account's address is told, with no link to follow.
		await expect.poll(() => smtp.messages.length, { timeout: 5000 }).toBe(2);
		expect(textOf(smtp.messages[1])).not.toMatch(/https?:/);
	});

	it('works once, and two forms sent together change it once', async () => {
		const user = await seed();
		const token = await linkFor(user.email);
		const answers = await Promise.all([choose(token, CHOSEN), choose(token, OTHER)]);
		expect(answers.filter(({ location }) => location)).toHaveLength(1);
		expect(answers.filter(({ ended }) => ended)).toHaveLength(1);
		expect(await check(token)).toMatchObject({ ended: true });
		expect(await choose(token, 'password-reset-smoke-third')).toMatchObject({ ended: true });
		expect(
			await prisma.securityEvent.count({
				where: { userId: user.id, kind: 'password_reset_by_mail' }
			})
		).toBe(1);
	});

	it('ends after one hour', async () => {
		const user = await seed();
		const token = await linkFor(user.email);
		after(59 * MINUTE);
		expect(await check(token)).toMatchObject({ email: user.email });
		after(61 * MINUTE);
		expect(await check(token)).toMatchObject({ ended: true });
		expect(await choose(token)).toMatchObject({ ended: true });
	});

	it('sends nothing to a suspended account, and opens nothing with a link it already had (#2032)', async () => {
		const user = await seed();
		const token = await linkFor(user.email);
		const suspend = (suspendedAt: Date | null) =>
			prisma.user.update({ where: { id: user.id }, data: { suspendedAt } });
		await suspend(new Date());
		const before = smtp.messages.length;

		// The answer is the one any address gets.
		expect(await ask(user.email)).toEqual({ sentTo: user.email });
		await quiet();
		expect(smtp.messages).toHaveLength(before);
		expect(await check(token)).toMatchObject({ ended: true });
		expect(await choose(token)).toMatchObject({ ended: true });

		await suspend(null);
		expect((await signIn(user.email, OLD)).location).toBe('/');
	});

	it('suspended after the link was read and before the password is written, is refused', async () => {
		const user = await seed({ suspendedAt: new Date() });
		const written = await prisma.$transaction((tx) =>
			resetPassword(tx, user, 'another-hash', { browser: null, os: null, network: null })
		);
		expect(written).toBeNull();
	});

	it('ends with a password changed some other way', async () => {
		const user = await seed();
		const token = await linkFor(user.email);
		await prisma.user.update({
			where: { id: user.id },
			data: { passwordHash: await hashPassword(OTHER) }
		});
		expect(await choose(token)).toMatchObject({ ended: true });
	});

	it('opens no account but its own, and no part of it can be changed', async () => {
		const [user, victim] = [await seed(), await seed()];
		const [id, expiry, seal] = (await linkFor(user.email)).split('.');
		const later = (parseInt(expiry, 36) + 60 * MINUTE).toString(36);
		const flipped = `${seal.slice(0, -1)}${seal.endsWith('0') ? '1' : '0'}`;
		for (const token of [
			'',
			'.',
			'..',
			`${id}.${expiry}`,
			`${id}.${expiry}.`,
			`${id}.${expiry}.${flipped}`,
			`${id}.${expiry}.${seal}.`,
			`${id}.${expiry}.${seal.toUpperCase()}x`,
			`${victim.id}.${expiry}.${seal}`,
			`${id}.${later}.${seal}`,
			`${crypto.randomUUID()}.${expiry}.${seal}`,
			`${id}\u0000.${expiry}.${seal}`
		]) {
			expect({ token, ...(await check(token)) }).toMatchObject({ token, ended: true });
			expect({ token, ...(await choose(token)) }).toMatchObject({ token, ended: true });
		}
	});

	it('leaves two-factor on, and asks for its code at the next sign-in', async () => {
		const user = await seed({
			totpEnabled: true,
			totpSecretEncrypted: encryptTotpSecret(generateTotpSecretBase32())
		});
		await choose(await linkFor(user.email));
		const { location, browser } = await signIn(user.email, CHOSEN);
		expect(location).toMatch(/^\/login\/verify-totp/);
		expect(browser.value(MFA_PENDING_COOKIE)).toBeTruthy();
		expect(browser.value(SESSION_COOKIE)).toBeUndefined();
	});

	it('takes the place of a temporary password, which cannot be the one chosen', async () => {
		const user = await seed({
			forcePasswordChange: true,
			temporaryPasswordExpiresAt: new Date(start - MINUTE)
		});
		const token = await linkFor(user.email);
		expect((await choose(token, OLD)).error).toBe(m.password_error_temporary());
		expect((await choose(token)).location).toBeTruthy();
		expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
			forcePasswordChange: false,
			temporaryPasswordExpiresAt: null
		});
		expect((await signIn(user.email, CHOSEN)).location).toBe('/');
	});

	it('holds the new password to the rules, and keeps the link', async () => {
		const user = await seed();
		const token = await linkFor(user.email);
		expect((await choose(token, 'short')).error).toBe(m.password_error_too_short({ min: 12 }));
		expect((await choose(token, CHOSEN, OTHER)).error).toBe(m.settings_password_mismatch());
		const afterTheApp = 'budgetpilot-12';
		expect((await choose(token, afterTheApp)).error).toBe(m.password_error_context());
		expect((await choose(token)).location).toBeTruthy();
	});

	it('lets in an owner whose wrong passwords had filled the limit', async () => {
		const user = await seed();
		for (let i = 0; i < 5; i++) await signIn(user.email, `wrong-password-${i}`);
		expect((await signIn(user.email, OLD)).error).toBe(m.login_error_too_many_attempts());
		await choose(await linkFor(user.email));
		expect((await signIn(user.email, CHOSEN)).location).toBe('/');
	});
});

describe('the address typed', () => {
	it('gets the same answer with no account, and no mail', async () => {
		const email = `nobody-${crypto.randomUUID()}@budgetpilot.invalid`;
		expect(await ask(email)).toEqual({ sentTo: email });
		await quiet();
		expect(smtp.messages).toEqual([]);
	});

	it('finds the account whatever its capitals, and no other spelling', async () => {
		const user = await seed({ email: `reset-e-${crypto.randomUUID()}@budgetpilot.invalid` });
		await ask(user.email.replace('reset-e', 'reset-é'));
		await quiet();
		expect(smtp.messages).toEqual([]);
		await ask(` ${user.email.toUpperCase()} `);
		await expect.poll(() => smtp.messages.length, { timeout: 5000 }).toBe(1);
	});

	it('is never the placeholder nobody signs in as', async () => {
		const user = await seed({ passwordHash: UNCLAIMED });
		await ask(user.email);
		await quiet();
		expect(smtp.messages).toEqual([]);
		// Not even with a link that is well signed.
		expect(await check(signResetLink(user, new Date()))).toMatchObject({ ended: true });
	});

	it('is refused when it is no address', async () => {
		expect(await ask('nobody')).toMatchObject({
			status: 400,
			error: m.register_error_invalid_email()
		});
	});

	it('keeps its owner able to ask whatever one stranger asks', async () => {
		const user = await seed();
		const [stranger, others] = [freshAddress(), [freshAddress(), freshAddress(), freshAddress()]];
		const asks = async (ip: string, times: number) => {
			for (let i = 0; i < times; i++) expect((await ask(user.email, ip)).sentTo).toBeTruthy();
		};
		await asks(stranger, 5);
		expect((await ask(user.email, stranger)).status).toBe(429);
		await expect.poll(() => smtp.messages.length, { timeout: 5000 }).toBe(5);
		// Ten in a day for one visitor; the page then answers the same, and nothing leaves.
		after(16 * MINUTE);
		await asks(stranger, 5);
		await expect.poll(() => smtp.messages.length, { timeout: 5000 }).toBe(10);
		after(32 * MINUTE);
		await asks(stranger, 2);
		await quiet();
		expect(smtp.messages).toHaveLength(10);
		await linkFor(user.email);
		// Thirty in all, however many they are.
		await asks(others[0], 5);
		await asks(others[1], 5);
		await asks(others[2], 5);
		await expect.poll(() => smtp.messages.length, { timeout: 5000 }).toBe(26);
		await asks(freshAddress(), 5);
		await quiet();
		// Five at once for four places: some may refuse each other, never one too many.
		expect(smtp.messages.length).toBeGreaterThanOrEqual(26);
		expect(smtp.messages.length).toBeLessThanOrEqual(30);
		// The day after, all of it again.
		after(25 * 60 * MINUTE);
		await linkFor(user.email);
	});

	describe('behind a proxy that hides its visitors', () => {
		const proxy = freshAddress();
		beforeEach(() => void vi.stubEnv('TRUSTED_PROXIES', proxy.replace(/::1$/, '::/64')));

		it('is counted by the address typed, account or not', async () => {
			const user = await seed();
			for (const email of [user.email, `nobody-${crypto.randomUUID()}@budgetpilot.invalid`]) {
				for (let i = 0; i < 5; i++) expect(await ask(email, proxy)).toEqual({ sentTo: email });
				expect(await ask(email, proxy)).toMatchObject({ status: 429 });
				await quiet();
			}
		});

		it('ten a second are answered, whatever the addresses', async () => {
			const burst = await Promise.all(
				Array.from({ length: 30 }, () =>
					ask(`nobody-${crypto.randomUUID()}@budgetpilot.invalid`, proxy)
				)
			);
			expect(burst.filter(({ sentTo }) => sentTo)).toHaveLength(10);
			await quiet();
			const user = await seed();
			expect(await ask(user.email, proxy)).toEqual({ sentTo: user.email });
			await quiet();
		});
	});

	it('is asked five times from one visitor, whatever the address', async () => {
		const ip = freshAddress();
		const nobody = () => ask(`nobody-${crypto.randomUUID()}@budgetpilot.invalid`, ip);
		for (let i = 0; i < 5; i++) expect((await nobody()).sentTo).toBeTruthy();
		expect((await nobody()).status).toBe(429);
	});
});

describe('where no link can be sent', () => {
	const closings: Record<string, () => void> = {
		'no mail server': () => vi.stubEnv('BP_SMTP_HOST', ''),
		'no address of its own': () => vi.stubEnv('ORIGIN', ''),
		'turned off in .env': () => vi.stubEnv('BP_PASSWORD_RESET_MAIL', 'off'),
		'turned off in Admin': () =>
			void holdStoredSettings([{ name: 'BP_PASSWORD_RESET_MAIL', value: 'off' }])
	};
	it.each(Object.entries(closings))('%s: says so, and an earlier link ends', async (_, close) => {
		const user = await seed();
		const token = await linkFor(user.email);
		close();
		const { load } = await import('../../../routes/forgot-password/+page.server');
		expect(await (load as unknown as () => unknown)()).toEqual({ available: false });
		expect((await ask(user.email)).status).toBe(400);
		expect(await check(token)).toMatchObject({ ended: true });
		expect(await choose(token)).toMatchObject({ ended: true });
		await quiet();
		expect(smtp.messages).toHaveLength(1);
	});
});
