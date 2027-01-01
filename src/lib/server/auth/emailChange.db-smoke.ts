import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRedirect, type Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import * as m from '$lib/paraglide/messages';
import {
	BACKFILL_USER_EMAIL,
	createSession,
	hashPassword,
	readSessionUser,
	SESSION_COOKIE
} from '$lib/server/auth';
import { encryptTotpSecret, generateTotpSecretBase32 } from '$lib/server/auth/totp';
import { encryptSecret } from '$lib/server/crypto';
import { prisma } from '$lib/server/db';
import { startSmtpServer, type SmtpServer } from '$lib/server/mail/smtpServer.testing';
import { requestEvent } from '$lib/testing/requestEvent';
import { EMAIL_CHANGE_COOKIE, writeNewEmail } from './emailChange';
import { readResetLink, signResetLink } from './passwordReset';

/**
 * #2030 against a real engine and a real SMTP socket: a member's own address, from the one typed to
 * the one in force. Every step is the real route action, and the code is read from the mail.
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

const PASSWORD = 'email-change-smoke-password';
const MINUTE = 60_000;
const created: string[] = [];
let smtp: SmtpServer;
let start: number;
let passwordHash: string;

const freshEmail = () => `email-change-${crypto.randomUUID()}@budgetpilot.invalid`;
const freshAddress = () => {
	const id = crypto.randomUUID();
	return `2001:${id.slice(9, 13)}:${id.slice(14, 18)}:${id.slice(19, 23)}::1`;
};

beforeAll(async () => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
	passwordHash = await hashPassword(PASSWORD);
	smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
});
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	start = Date.now();
	vi.stubEnv('ORIGIN', 'https://budget.example.test');
	vi.stubEnv('BP_SMTP_HOST', '127.0.0.1');
	vi.stubEnv('BP_SMTP_PORT', String(smtp.port));
	vi.stubEnv('BP_SMTP_SECURITY', 'off');
	vi.stubEnv('BP_SMTP_FROM', 'budget@budgetpilot.invalid');
	// The mail to the old address is `securityNotice.db-smoke.ts`'s: here only the codes are counted.
	vi.stubEnv('BP_SECURITY_MAIL', 'off');
	smtp.messages.length = 0;
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
	await smtp.close();
});

const after = (ms: number) => vi.setSystemTime(start + ms);
const withoutMail = () => vi.stubEnv('BP_SMTP_HOST', '');

function jar(values = new Map<string, string>()) {
	const cookies = {
		get: (name: string) => values.get(name),
		set: (name: string, value: string) => void values.set(name, value),
		delete: (name: string) => void values.delete(name)
	} as unknown as Cookies;
	return { cookies, values };
}
type Browser = ReturnType<typeof jar>;

async function seed(data: Record<string, unknown> = {}) {
	const user = await prisma.user.create({
		data: { email: freshEmail(), passwordHash, ...data }
	});
	created.push(user.id);
	return user;
}

async function signIn(userId: string): Promise<Browser> {
	const browser = jar();
	await createSession(userId, browser.cookies, null);
	return browser;
}

/** A member, and the browser they are signed in on. */
async function member(data: Record<string, unknown> = {}) {
	const user = await seed(data);
	return { user, browser: await signIn(user.id) };
}

interface Answer {
	status?: number;
	location?: string;
	emailError?: string;
	emailCodeSent?: boolean;
	emailChanged?: boolean;
}

async function post(
	action: 'changeEmail' | 'confirmEmail' | 'resendEmailCode' | 'cancelEmail',
	browser: Browser,
	fields: Record<string, string> = {}
): Promise<Answer> {
	const { actions } = await import('../../../routes/settings/+page.server');
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	const ip = freshAddress();
	try {
		const answer = (await (actions[action] as (event: unknown) => Promise<unknown>)(
			requestEvent({
				cookies: browser.cookies,
				getClientAddress: () => ip,
				request: new Request('http://localhost/settings', { method: 'POST', body }),
				// As the hook resolves it: null once the session has ended.
				locals: { user: await readSessionUser(browser.values.get(SESSION_COOKIE)) }
			})
		)) as { status?: number; data?: object } | undefined;
		return { ...answer, ...answer?.data };
	} catch (thrown) {
		if (!isRedirect(thrown)) throw thrown;
		return { location: thrown.location };
	}
}

const ask = (browser: Browser, newEmail: string, fields: Record<string, string> = {}) =>
	post('changeEmail', browser, { newEmail, currentPassword: PASSWORD, ...fields });
const confirm = (browser: Browser, emailCode: string) =>
	post('confirmEmail', browser, { emailCode });

const textOf = (message: string) =>
	Buffer.from(
		message
			.replace(/=\r?\n/g, '')
			.replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
		'latin1'
	).toString('utf8');
const recipientOf = (message: string) => /^To: (\S+)/m.exec(message)?.[1];
const codeIn = (message: string) => /\b\d{6}\b/.exec(textOf(message).split('\r\n\r\n')[1])?.[0];

async function codeFor(browser: Browser, newEmail: string): Promise<string> {
	const before = smtp.messages.length;
	expect(await ask(browser, newEmail)).toEqual({ emailCodeSent: true });
	expect(smtp.messages).toHaveLength(before + 1);
	expect(recipientOf(smtp.messages[before])).toBe(newEmail);
	return codeIn(smtp.messages[before]) ?? '';
}

const emailOf = async (id: string) =>
	(await prisma.user.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;
const changes = (userId: string) =>
	prisma.securityEvent.count({ where: { userId, kind: 'email_changed' } });
const wrongFor = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('a member changes their address', () => {
	it('keeps the old one until the code sent to the new one comes back', async () => {
		const { user, browser } = await member();
		const elsewhere = await signIn(user.id);
		const link = signResetLink(user, new Date());
		const newEmail = freshEmail();
		const code = await codeFor(browser, `  ${newEmail.toUpperCase()} `.trim().toLowerCase());
		expect(await emailOf(user.id)).toBe(user.email);
		expect(await changes(user.id)).toBe(0);

		expect(await confirm(browser, ` ${code.slice(0, 3)} ${code.slice(3)} `)).toEqual({
			emailChanged: true
		});
		expect(await emailOf(user.id)).toBe(newEmail);
		expect(await changes(user.id)).toBe(1);
		expect(browser.values.has(EMAIL_CHANGE_COOKIE)).toBe(false);
		// Signed in everywhere still, and a reset link mailed to the old address opens nothing.
		for (const { values } of [browser, elsewhere])
			expect((await readSessionUser(values.get(SESSION_COOKIE)))?.email).toBe(newEmail);
		expect(await readResetLink(link)).toBeNull();
	});

	it('sends a link with the code once the address of the app is known', async () => {
		const { browser } = await member();
		vi.stubEnv('ORIGIN', '');
		await codeFor(browser, freshEmail());
		expect(textOf(smtp.messages[0])).not.toContain('http');
		vi.stubEnv('ORIGIN', 'https://budget.example.test');
		const code = await codeFor(browser, freshEmail());
		expect(textOf(smtp.messages[1])).toContain(
			`https://budget.example.test/settings?view=account#email-code-${code}`
		);
	});

	it('asks for the password, and for the second factor when it is on', async () => {
		const { user, browser } = await member();
		const newEmail = freshEmail();
		for (const currentPassword of ['', 'not-the-password'])
			expect(await ask(browser, newEmail, { currentPassword })).toMatchObject({ status: 400 });
		const guarded = await member({
			totpEnabled: true,
			totpSecretEncrypted: encryptTotpSecret(generateTotpSecretBase32())
		});
		expect(await ask(guarded.browser, newEmail)).toMatchObject({ status: 400 });
		expect(smtp.messages).toEqual([]);
		expect(browser.values.has(EMAIL_CHANGE_COOKIE)).toBe(false);
		withoutMail();
		expect(await ask(guarded.browser, newEmail)).toMatchObject({ status: 400 });
		expect(await emailOf(guarded.user.id)).toBe(guarded.user.email);
		expect(await emailOf(user.id)).toBe(user.email);
	});

	it.each([true, false])(
		'refuses what is no new address of theirs, with a mail server: %s',
		async (mail) => {
			if (!mail) withoutMail();
			const { user, browser } = await member();
			for (const typed of ['', 'not an address', 'é@budgetpilot.invalid', BACKFILL_USER_EMAIL])
				expect([typed, (await ask(browser, typed)).status]).toEqual([typed, 400]);
			expect(await ask(browser, user.email.toUpperCase())).toMatchObject({
				status: 400,
				emailError: m.email_change_error_same()
			});
			expect(smtp.messages).toEqual([]);
			expect(await emailOf(user.id)).toBe(user.email);
		}
	);

	it('takes five codes at most, however they are sent', async () => {
		const { user, browser } = await member();
		const code = await codeFor(browser, freshEmail());
		const wrong = wrongFor(code);
		// What a script does to start the count again: the same cookie in another spelling.
		const sealed = browser.values.get(EMAIL_CHANGE_COOKIE)!;
		const respelled = jar(new Map(browser.values).set(EMAIL_CHANGE_COOKIE, `${sealed}=`));
		expect(await confirm(browser, '12')).toMatchObject({ emailError: m.alert_mail_error_code() });
		const burst = await Promise.all(
			Array.from({ length: 12 }, (_, i) =>
				confirm(i % 2 ? jar(new Map(browser.values)) : respelled, wrong)
			)
		);
		expect(
			burst.filter(({ emailError }) => emailError === m.alert_mail_error_code()).length
		).toBeLessThanOrEqual(5);
		const again = jar(new Map(browser.values).set(EMAIL_CHANGE_COOKIE, sealed));
		expect((await confirm(again, wrong)).status).toBe(400);
		const spent = jar(new Map(browser.values).set(EMAIL_CHANGE_COOKIE, sealed));
		// Every wrong one is counted, so the right one comes too late once five were.
		for (let i = 0; i < 5; i++) await confirm(spent, wrong);
		spent.values.set(EMAIL_CHANGE_COOKIE, sealed);
		expect(await confirm(spent, code)).toMatchObject({
			status: 400,
			emailError: m.alert_mail_error_expired()
		});
		expect(await emailOf(user.id)).toBe(user.email);
	});

	it('ends after ten minutes', async () => {
		const { user, browser } = await member();
		const newEmail = freshEmail();
		const code = await codeFor(browser, newEmail);
		const sealed = browser.values.get(EMAIL_CHANGE_COOKIE)!;
		after(11 * MINUTE);
		expect(await confirm(browser, code)).toMatchObject({
			emailError: m.alert_mail_error_expired()
		});
		expect(await emailOf(user.id)).toBe(user.email);
		after(9 * MINUTE);
		browser.values.set(EMAIL_CHANGE_COOKIE, sealed);
		expect(await confirm(browser, code)).toEqual({ emailChanged: true });
	});

	it('works only in the session that asked', async () => {
		const { user, browser } = await member();
		const victim = await member();
		const code = await codeFor(browser, freshEmail());
		const sealed = browser.values.get(EMAIL_CHANGE_COOKIE)!;
		for (const other of [victim.browser, await signIn(user.id)]) {
			other.values.set(EMAIL_CHANGE_COOKIE, sealed);
			expect(await confirm(other, code)).toMatchObject({ status: 400 });
		}
		// A value of ours that is no pending change, and one that is not ours.
		for (const forged of [encryptSecret('{}'), encryptSecret('x'), 'a:b:c', '']) {
			const copy = jar(new Map(browser.values).set(EMAIL_CHANGE_COOKIE, forged));
			expect(await confirm(copy, code)).toMatchObject({ status: 400 });
		}
		expect(await emailOf(user.id)).toBe(user.email);
		expect(await emailOf(victim.user.id)).toBe(victim.user.email);

		await prisma.session.updateMany({
			where: { userId: user.id },
			data: { revokedAt: new Date() }
		});
		expect((await confirm(browser, code)).location).toMatch(/^\/login/);
		expect(await emailOf(user.id)).toBe(user.email);
	});

	it('is one change, sent twice at once or again after a lost answer', async () => {
		const { user, browser } = await member();
		const newEmail = freshEmail();
		const code = await codeFor(browser, newEmail);
		const copies = [1, 2, 3].map(() => jar(new Map(browser.values)));
		expect(await Promise.all(copies.slice(0, 2).map((copy) => confirm(copy, code)))).toEqual([
			{ emailChanged: true },
			{ emailChanged: true }
		]);
		expect(await confirm(copies[2], code)).toEqual({ emailChanged: true });
		expect(await changes(user.id)).toBe(1);
	});

	it('does not put an address back with an older code', async () => {
		const { user, browser } = await member();
		const [first, second] = [freshEmail(), freshEmail()];
		const code = await codeFor(browser, first);
		const older = jar(new Map(browser.values));
		expect(await confirm(browser, await codeFor(browser, second))).toEqual({ emailChanged: true });
		older.values.set(SESSION_COOKIE, browser.values.get(SESSION_COOKIE)!);
		expect(await confirm(older, code)).toMatchObject({
			emailError: m.alert_mail_error_expired()
		});
		expect(await emailOf(user.id)).toBe(second);
	});

	// Asked from one session, overtaken from another: a code sent again would put it back in force.
	it('is over once the account has another address, a new code included', async () => {
		const { user, browser } = await member();
		const elsewhere = await signIn(user.id);
		const code = await codeFor(browser, freshEmail());
		const newEmail = freshEmail();
		await confirm(elsewhere, await codeFor(elsewhere, newEmail));
		const sent = smtp.messages.length;
		const over = { status: 400, emailError: m.alert_mail_error_expired() };
		expect(await post('resendEmailCode', browser)).toMatchObject(over);
		expect(await confirm(browser, code)).toMatchObject(over);
		expect(smtp.messages).toHaveLength(sent);
		expect(await emailOf(user.id)).toBe(newEmail);
	});

	// The address is the one it was asked from again, which must not bring its code back to life.
	it('stays over when the account goes back to the address it had', async () => {
		const { user, browser } = await member();
		const newEmail = freshEmail();
		const code = await codeFor(browser, newEmail);
		const copy = browser.values.get(EMAIL_CHANGE_COOKIE)!;
		expect(await confirm(browser, code)).toEqual({ emailChanged: true });
		after(MINUTE);
		const elsewhere = await signIn(user.id);
		await confirm(elsewhere, await codeFor(elsewhere, user.email));

		const over = { status: 400, emailError: m.alert_mail_error_expired() };
		browser.values.set(EMAIL_CHANGE_COOKIE, copy);
		expect(await confirm(browser, code)).toMatchObject(over);
		browser.values.set(EMAIL_CHANGE_COOKIE, copy);
		expect(await post('resendEmailCode', browser)).toEqual({ emailCodeSent: true });
		const again = codeIn(smtp.messages.at(-1)!)!;
		expect(await confirm(browser, again)).toMatchObject(over);
		expect(await emailOf(user.id)).toBe(user.email);
	});

	it('keeps its code when the database fails, for the same form sent again', async () => {
		const { user, browser } = await member();
		const newEmail = freshEmail();
		const code = await codeFor(browser, newEmail);
		const failing = vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('disk full'));
		// Once: the try is counted outside a transaction.
		await expect(confirm(browser, code)).rejects.toThrow('disk full');
		failing.mockRestore();
		expect(await confirm(browser, code)).toEqual({ emailChanged: true });
		expect(await emailOf(user.id)).toBe(newEmail);
	});

	// MariaDB reads « é » as « e »: an address from before the ASCII rule is its own plain form.
	it('takes the plain form of an accented address', async () => {
		const plain = freshEmail();
		const { user, browser } = await member({ email: plain.replace('email', 'émail') });
		await prisma.alertMail.create({
			data: { userId: user.id, address: plain, failures: 0, codeTries: 0 }
		});
		expect(await confirm(browser, await codeFor(browser, plain))).toEqual({ emailChanged: true });
		expect(await emailOf(user.id)).toBe(plain);
	});

	it('sends the code again, and lets go of the change', async () => {
		const { user, browser } = await member();
		const newEmail = freshEmail();
		await codeFor(browser, newEmail);
		expect(await post('resendEmailCode', browser)).toEqual({ emailCodeSent: true });
		expect(smtp.messages.map(recipientOf)).toEqual([newEmail, newEmail]);
		expect(await confirm(browser, codeIn(smtp.messages[1]) ?? '')).toEqual({ emailChanged: true });
		await codeFor(browser, user.email);
		await post('cancelEmail', browser);
		expect(browser.values.has(EMAIL_CHANGE_COOKIE)).toBe(false);
		expect(await post('resendEmailCode', browser)).toMatchObject({ status: 400 });
	});

	it('keeps nothing when the mail did not leave', async () => {
		const { browser } = await member();
		vi.stubEnv('BP_SMTP_PORT', '1');
		expect(await ask(browser, freshEmail())).toMatchObject({
			status: 400,
			emailError: m.alert_mail_error_failed()
		});
		expect(browser.values.has(EMAIL_CHANGE_COOKIE)).toBe(false);
	});

	it('limits how many codes leave', async () => {
		const { browser } = await member();
		const answers = [];
		for (let i = 0; i < 6; i++) answers.push((await ask(browser, freshEmail())).status);
		expect(answers).toEqual([undefined, undefined, undefined, undefined, undefined, 429]);
		expect(smtp.messages).toHaveLength(5);
	});
});

describe('an address another account uses', () => {
	it('gets the same answer, and its owner a mail with no code', async () => {
		const { user, browser } = await member();
		const victim = await seed();
		expect(await ask(browser, victim.email)).toEqual({ emailCodeSent: true });
		expect(browser.values.has(EMAIL_CHANGE_COOKIE)).toBe(true);
		const [mail] = smtp.messages;
		expect(recipientOf(mail)).toBe(victim.email);
		expect(codeIn(mail)).toBeUndefined();
		expect(textOf(mail)).not.toContain(user.email);
		expect(await confirm(browser, '123456')).toMatchObject({
			emailError: m.alert_mail_error_code()
		});
		expect(await post('resendEmailCode', browser)).toEqual({ emailCodeSent: true });
		expect(codeIn(smtp.messages[1])).toBeUndefined();
		expect(await emailOf(user.id)).toBe(user.email);
	});

	it('is refused when it was taken since the code left', async () => {
		const { user, browser } = await member();
		const newEmail = freshEmail();
		const code = await codeFor(browser, newEmail);
		await seed({ email: newEmail });
		expect(await confirm(browser, code)).toMatchObject({
			status: 400,
			emailError: m.email_change_error_unavailable()
		});
		expect(await emailOf(user.id)).toBe(user.email);
		expect(await changes(user.id)).toBe(0);
	});

	it('is refused without a mail server, under the same limit', async () => {
		withoutMail();
		const { user, browser } = await member();
		const victim = await seed();
		const answers = [];
		for (let i = 0; i < 6; i++) answers.push(await ask(browser, victim.email));
		expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 400, 400, 429]);
		expect(answers[0].emailError).toBe(m.email_change_error_unavailable());
		expect(await emailOf(user.id)).toBe(user.email);
	});
});

describe('without a mail server', () => {
	// Two such forms read the same address before either writes: only the address itself tells them apart.
	it('writes over the address it was asked from, and no other', async () => {
		const user = await seed();
		const origin = { browser: null, os: null, network: null };
		const write = (from: string) =>
			prisma.$transaction((tx) =>
				writeNewEmail(tx, user.id, { from, to: freshEmail(), last: null, confirmed: false }, origin)
			);
		expect(await write(freshEmail())).toBe('superseded');
		expect(await emailOf(user.id)).toBe(user.email);
		expect(await write(user.email)).toBe('changed');
	});

	it('changes the address at once, and hands the browser a new session token', async () => {
		withoutMail();
		const { user, browser } = await member();
		const before = browser.values.get(SESSION_COOKIE);
		const newEmail = freshEmail();
		expect(await ask(browser, newEmail)).toEqual({ emailChanged: true });
		expect(await emailOf(user.id)).toBe(newEmail);
		expect(await changes(user.id)).toBe(1);
		expect(browser.values.get(SESSION_COOKIE)).not.toBe(before);
		expect(smtp.messages).toEqual([]);
	});
});

describe('the alerts by mail', () => {
	const alertsTo = (userId: string, address: string | null, pending = false) =>
		prisma.alertMail.create({
			data: {
				userId,
				address,
				failures: 3,
				codeTries: pending ? 2 : 0,
				...(pending && {
					pendingEncrypted: encryptSecret('{}'),
					codeExpiresAt: new Date(Date.now() + 5 * MINUTE)
				})
			}
		});
	const stored = (userId: string) => prisma.alertMail.findUnique({ where: { userId } });

	it('follow the account to its confirmed address', async () => {
		const { user, browser } = await member();
		await alertsTo(user.id, user.email, true);
		const newEmail = freshEmail();
		await confirm(browser, await codeFor(browser, newEmail));
		expect(await stored(user.id)).toMatchObject({
			address: newEmail,
			failures: 0,
			pendingEncrypted: null,
			codeExpiresAt: null,
			codeTries: 0
		});
	});

	it('stop rather than go to an address nobody confirmed', async () => {
		withoutMail();
		const { user, browser } = await member();
		await alertsTo(user.id, user.email);
		await ask(browser, freshEmail());
		expect(await stored(user.id)).toBeNull();
	});

	it('keep going to another address of the member', async () => {
		const { user, browser } = await member();
		await alertsTo(user.id, 'elsewhere@budgetpilot.invalid');
		await confirm(browser, await codeFor(browser, freshEmail()));
		expect(await stored(user.id)).toMatchObject({
			address: 'elsewhere@budgetpilot.invalid',
			failures: 3
		});
	});

	// A run that read the old address before the change sends nothing once this row has moved.
	it('stop a run that read the old address', async () => {
		const { user, browser } = await member();
		const before = new Date(start - MINUTE);
		await prisma.alertPush.create({
			data: {
				userId: user.id,
				topicSeed: 'seed',
				locale: 'en',
				details: false,
				failures: 0,
				primed: true,
				updatedAt: before
			}
		});
		await confirm(browser, await codeFor(browser, freshEmail()));
		const row = await prisma.alertPush.findUniqueOrThrow({ where: { userId: user.id } });
		expect(row.updatedAt).not.toEqual(before);
	});

	// Its mail was on its way to the old address when the account took the new one.
	it('are not turned on at the old address by a code asked for before', async () => {
		const { user, browser } = await member();
		const code = await codeFor(browser, freshEmail());
		const before = await readSessionUser(browser.values.get(SESSION_COOKIE));
		expect(await confirm(browser, code)).toEqual({ emailChanged: true });
		const { actions } = await import('../../../routes/settings/alerts/+page.server');
		const asked = (actions.mailCode as (event: unknown) => Promise<unknown>)(
			requestEvent({
				cookies: browser.cookies,
				getClientAddress: freshAddress,
				request: new Request('http://localhost/', { method: 'POST', body: new FormData() }),
				locals: { user: before }
			})
		);
		await expect(asked).rejects.toMatchObject({ location: '/settings/alerts' });
		expect(recipientOf(smtp.messages.at(-1)!)).toBe(user.email);
		expect(await stored(user.id)).toBeNull();
	});
});
