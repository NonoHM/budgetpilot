import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRedirect, type Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import * as m from '$lib/paraglide/messages';
import { hashPassword, hashSessionToken, readSessionUser, SESSION_COOKIE } from '$lib/server/auth';
import { claimSignUpMail } from '$lib/server/auth/rateLimit';
import { prisma } from '$lib/server/db';
import { startSmtpServer, type SmtpServer } from '$lib/server/mail/smtpServer.testing';
import { requestEvent } from '$lib/testing/requestEvent';
import * as form from '../+page.server';
import * as confirm from './+page.server';

/**
 * #2030 against a real engine and a real SMTP socket: an open sign-up, from the form to the account.
 * Every step is the real route, and the code is read from the mail.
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

const PASSWORD = 'sign-up-confirm-smoke-password';
const MINUTE = 60_000;
const DOMAIN = '@sign-up-confirm.invalid';
let smtp: SmtpServer;
let start: number;
let administratorId: string;

const freshEmail = () => `new-${crypto.randomUUID()}${DOMAIN}`;
const freshAddress = () => {
	const id = crypto.randomUUID();
	return `2001:${id.slice(9, 13)}:${id.slice(14, 18)}:${id.slice(19, 23)}::1`;
};

beforeAll(async () => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
	smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
	const administrator = await prisma.user.create({
		data: { email: freshEmail(), passwordHash: await hashPassword(PASSWORD), role: 'ADMIN' }
	});
	administratorId = administrator.id;
});
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	start = Date.now();
	env.REGISTRATION_MODE = 'open';
	vi.stubEnv('ORIGIN', 'https://budget.example.test');
	vi.stubEnv('BP_SMTP_HOST', '127.0.0.1');
	vi.stubEnv('BP_SMTP_PORT', String(smtp.port));
	vi.stubEnv('BP_SMTP_SECURITY', 'off');
	vi.stubEnv('BP_SMTP_FROM', 'budget@budgetpilot.invalid');
	vi.stubEnv('BP_SECURITY_MAIL', 'off');
	smtp.messages.length = 0;
});
afterEach(() => {
	env.REGISTRATION_MODE = undefined;
	vi.useRealTimers();
	vi.unstubAllEnvs();
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
	await smtp.close();
});

const after = (ms: number) => vi.setSystemTime(start + ms);

function jar(values = new Map<string, string>()) {
	const cookies = {
		get: (name: string) => values.get(name),
		set: (name: string, value: string) => void values.set(name, value),
		delete: (name: string) => void values.delete(name)
	} as unknown as Cookies;
	return { cookies, values };
}
type Browser = ReturnType<typeof jar>;

interface Answer {
	status?: number;
	location?: string;
	error?: string;
	resent?: boolean;
}

async function post(
	path: string,
	action: unknown,
	browser: Browser,
	fields: Record<string, string>,
	{ ip = freshAddress(), user = null as object | null } = {}
): Promise<Answer> {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	const url = new URL(path, 'https://budget.example.test');
	try {
		const answer = (await (action as (event: unknown) => unknown)(
			requestEvent({
				cookies: browser.cookies,
				locals: { user },
				url,
				request: new Request(url, { method: 'POST', body }),
				getClientAddress: () => ip
			})
		)) as { status?: number; data?: object } | undefined;
		return answer && 'data' in answer
			? { status: answer.status, ...answer.data }
			: { ...(answer as object) };
	} catch (caught) {
		if (isRedirect(caught)) return { status: caught.status, location: caught.location };
		throw caught;
	}
}

type Options = { ip?: string; user?: object | null };
const signUp = (browser: Browser, email: string, options?: Options, more = {}) =>
	post(
		'/register',
		form.actions.default,
		browser,
		{ email, password: PASSWORD, firstName: 'Ada', birthDate: '1990-05-04', ...more },
		options
	);
const typeCode = (browser: Browser, code: string, options?: Options) =>
	post('/register/confirm', confirm.actions.confirm, browser, { code }, options);
const resend = (browser: Browser, options?: Options) =>
	post('/register/confirm', confirm.actions.resend, browser, {}, options);
const shown = async (browser: Browser) =>
	(await confirm.load(requestEvent({ cookies: browser.cookies }))) as { address: string | null };

/** The body of each mail to this address, as its reader has it. */
const mailsTo = (email: string) =>
	smtp.messages
		.filter((message) => message.includes(`To: ${email}`))
		.map((message) =>
			Buffer.from(
				message
					.slice(message.indexOf('\r\n\r\n'))
					.replace(/=\r\n/g, '')
					.replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
				'latin1'
			).toString('utf8')
		);
const codeTo = (email: string) => /\b\d{6}\b/.exec(mailsTo(email).at(-1) ?? '')?.[0] ?? '';
const wrong = (code: string) => (code === '000000' ? '000001' : '000000');
const account = (email: string) => prisma.user.findUnique({ where: { email } });

describe('an open sign-up with a mail server', () => {
	it('makes the account once the code sent to the address came back', async () => {
		const browser = jar();
		const email = freshEmail();

		expect(await signUp(browser, email)).toEqual({ status: 303, location: '/register/confirm' });
		expect(await account(email)).toBeNull();
		expect(browser.values.has(SESSION_COOKIE)).toBe(false);
		expect(await shown(browser)).toEqual({ address: email });
		const code = codeTo(email);
		expect(mailsTo(email)[0]).toContain(
			`https://budget.example.test/register/confirm#email-code-${code}`
		);

		expect(await typeCode(browser, wrong(code))).toMatchObject({
			status: 400,
			error: m.alert_mail_error_code()
		});
		expect(await account(email)).toBeNull();

		expect(await typeCode(browser, ` ${code.slice(0, 3)} ${code.slice(3)} `)).toEqual({
			status: 303,
			location: '/'
		});
		const made = await account(email);
		expect(made).toMatchObject({
			role: 'USER',
			firstName: 'Ada',
			lastName: null,
			birthDate: new Date('1990-05-04T00:00:00Z')
		});
		const session = await readSessionUser(browser.values.get(SESSION_COOKIE));
		expect(session?.id).toBe(made?.id);
		expect(await prisma.category.count({ where: { userId: made!.id } })).toBeGreaterThan(0);
		expect(await shown(browser)).toEqual({ address: null });
	});

	it('answers the same for an address that has an account, and tells only its mailbox', async () => {
		const email = freshEmail();
		const owner = await prisma.user.create({ data: { email, passwordHash: 'x' } });
		const free = jar();
		const taken = jar();

		const answers = [await signUp(free, freshEmail()), await signUp(taken, email)];

		expect(answers[1]).toEqual(answers[0]);
		expect([...taken.values.keys()]).toEqual([...free.values.keys()]);
		expect(await shown(taken)).toEqual({ address: email });
		expect(mailsTo(email)).toHaveLength(1);
		expect(codeTo(email)).toBe('');
		expect(await typeCode(taken, '123456')).toMatchObject({ error: m.alert_mail_error_code() });
		expect(await account(email)).toMatchObject({ id: owner.id, passwordHash: 'x' });
	});

	it('takes the code in the browser that asked only', async () => {
		const browser = jar();
		const email = freshEmail();
		await signUp(browser, email);

		expect(await typeCode(jar(), codeTo(email))).toMatchObject({
			status: 400,
			error: m.alert_mail_error_expired()
		});
		expect(await account(email)).toBeNull();
	});

	it('ends with its ten minutes, and with its five tries', async () => {
		const late = jar();
		const email = freshEmail();
		await signUp(late, email);
		after(10 * MINUTE);
		expect(await shown(late)).toEqual({ address: null });
		expect(await typeCode(late, codeTo(email))).toMatchObject({
			error: m.alert_mail_error_expired()
		});
		after(0);

		const guessed = jar();
		const other = freshEmail();
		await signUp(guessed, other);
		const code = codeTo(other);
		for (let i = 0; i < 5; i += 1) await typeCode(guessed, wrong(code));
		expect(await typeCode(guessed, code)).toMatchObject({ error: m.alert_mail_error_expired() });
		expect(await account(other)).toBeNull();
	});

	it('sends another code, which takes the place of the first', async () => {
		const browser = jar();
		const email = freshEmail();
		await signUp(browser, email);
		const first = codeTo(email);

		expect(await resend(browser)).toEqual({ resent: true });
		const second = codeTo(email);
		expect(mailsTo(email)).toHaveLength(2);
		if (first !== second)
			expect(await typeCode(browser, first)).toMatchObject({ error: m.alert_mail_error_code() });
		expect(await typeCode(browser, second)).toMatchObject({ location: '/' });
		expect(await resend(jar())).toMatchObject({ error: m.alert_mail_error_expired() });
	});

	it('makes one account from a code sent twice, and says where to go', async () => {
		const browser = jar();
		const email = freshEmail();
		await signUp(browser, email);
		const copy = jar(new Map(browser.values));
		const code = codeTo(email);

		await typeCode(browser, code);
		expect(await typeCode(copy, code)).toEqual({
			status: 303,
			location: '/login?notice=account_exists'
		});
		expect(copy.values.has(SESSION_COOKIE)).toBe(false);
		expect(await prisma.user.count({ where: { email } })).toBe(1);
	});

	it('makes one account from a code sent twice at once', async () => {
		const browser = jar();
		const email = freshEmail();
		await signUp(browser, email);
		const code = codeTo(email);

		const answers = await Promise.all(
			[jar(new Map(browser.values)), browser].map((each) => typeCode(each, code))
		);
		expect(answers.map(({ location }) => location).sort()).toEqual([
			'/',
			'/login?notice=account_exists'
		]);
		expect(await prisma.user.count({ where: { email } })).toBe(1);
	});

	it('leaves a signed-in member their own session', async () => {
		const { createSession } = await import('$lib/server/auth');
		const member = await prisma.user.create({
			data: { email: freshEmail(), passwordHash: 'x' }
		});
		const browser = jar();
		await createSession(member.id, browser.cookies, null);
		const token = browser.values.get(SESSION_COOKIE);
		const user = await readSessionUser(token);
		const email = freshEmail();

		expect(await signUp(browser, email, { user })).toMatchObject({ location: '/register/confirm' });
		expect(await typeCode(browser, codeTo(email), { user })).toEqual({
			success: m.register_success_user_created()
		});
		expect(browser.values.get(SESSION_COOKIE)).toBe(token);
		expect((await readSessionUser(token))?.id).toBe(member.id);
		expect(await account(email)).toMatchObject({ role: 'USER' });
	});

	it('refuses an address no mail can reach, and the one of an instance nobody signed up on', async () => {
		for (const email of ['a@b@c.test', 'local-backfill@budgetpilot.local'])
			expect(await signUp(jar(), email)).toMatchObject({
				status: 400,
				error: m.register_error_invalid_email()
			});
	});

	it('makes no account once sign-ups were closed', async () => {
		const browser = jar();
		const email = freshEmail();
		await signUp(browser, email);
		env.REGISTRATION_MODE = 'admin_only';

		expect(await typeCode(browser, codeTo(email))).toMatchObject({
			status: 403,
			error: m.register_error_unavailable()
		});
		expect(await account(email)).toBeNull();
		expect(await resend(browser)).toMatchObject({ status: 403 });
		expect(mailsTo(email)).toHaveLength(1);
	});

	it('makes no account when the mail cannot leave', async () => {
		vi.stubEnv('BP_SMTP_PORT', '1');
		const browser = jar();
		const email = freshEmail();

		expect(await signUp(browser, email)).toMatchObject({
			status: 503,
			error: m.alert_mail_error_failed(),
			email
		});
		expect(await account(email)).toBeNull();
		expect(await shown(browser)).toEqual({ address: null });
	});

	it('gives the form back its address and names, and never the password', async () => {
		const browser = jar();
		const email = freshEmail();
		await signUp(browser, email);

		const data = await form.load(
			requestEvent({ cookies: browser.cookies, url: new URL('https://x.test/register') }) as never
		);
		expect(data).toMatchObject({
			typed: { email, profile: { firstName: 'Ada', lastName: '', birthDate: '1990-05-04' } }
		});
		expect(JSON.stringify(data)).not.toContain('$2');
	});

	/** How many codes leave for these addresses before the first refusal, one every four minutes. */
	async function sendsUntilRefused(ip: string, to: () => string): Promise<number> {
		for (let sent = 0; sent < 100; sent += 1) {
			vi.setSystemTime(Date.now() + 4 * MINUTE);
			if (await claimSignUpMail(to(), ip)) return sent;
		}
		return 100;
	}

	it('lets one visitor send ten codes a day to one address, and thirty in all', async () => {
		const ip = freshAddress();
		const email = freshEmail();
		expect(await sendsUntilRefused(ip, () => email)).toBe(10);
		expect(await signUp(jar(), email, { ip })).toMatchObject({ status: 429, email });
		expect(mailsTo(email)).toHaveLength(0);
		expect(await sendsUntilRefused(ip, freshEmail)).toBe(20);
		vi.setSystemTime(Date.now() + 16 * MINUTE);

		// Somebody else still reaches that address, to thirty in all.
		expect((await signUp(jar(), email)).status).toBe(303);
		expect(await sendsUntilRefused(freshAddress(), () => email)).toBe(10);
		expect(await sendsUntilRefused(freshAddress(), () => email)).toBe(9);
		expect((await signUp(jar(), email)).status).toBe(429);
		expect(mailsTo(email)).toHaveLength(1);
	});

	it('counts by address alone when a proxy hides its visitors', async () => {
		const proxy = freshAddress();
		vi.stubEnv('TRUSTED_PROXIES', proxy);
		expect(await sendsUntilRefused(proxy, freshEmail)).toBe(100);
		const email = freshEmail();
		expect(await sendsUntilRefused(proxy, () => email)).toBe(30);
	});

	it('mails five strangers at most from requests sent together, a proxy included', async () => {
		for (const hidden of [false, true]) {
			const ip = freshAddress();
			vi.stubEnv('TRUSTED_PROXIES', hidden ? ip : '');
			smtp.messages.length = 0;
			await Promise.all(Array.from({ length: 12 }, () => signUp(jar(), freshEmail(), { ip })));
			expect(smtp.messages.length).toBeLessThanOrEqual(5);
		}
	});

	it('answers a code sent again the same for an address that has an account', async () => {
		const email = freshEmail();
		await prisma.user.create({ data: { email, passwordHash: 'x' } });
		const browser = jar();
		await signUp(browser, email);
		expect(await resend(browser)).toEqual({ resent: true });
		expect(mailsTo(email)).toHaveLength(2);
		expect(codeTo(email)).toBe('');
	});

	it('keeps what waits out of scripts and of the other pages', async () => {
		const set = vi.fn();
		await signUp({ ...jar(), cookies: { get: () => undefined, set } as never }, freshEmail());
		expect(set).toHaveBeenCalledWith(
			'budgetpilot_sign_up',
			expect.not.stringContaining('@'),
			expect.objectContaining({ httpOnly: true, secure: true, sameSite: 'lax', path: '/register' })
		);
	});

	it('counts another code as a sign-up, in the same quarter of an hour', async () => {
		const ip = freshAddress();
		const browser = jar();
		await signUp(browser, freshEmail(), { ip });
		for (let i = 0; i < 4; i += 1) expect(await resend(browser, { ip })).toEqual({ resent: true });
		expect(await resend(browser, { ip })).toMatchObject({ status: 429 });
	});
});

describe('a sign-up that needs no code', () => {
	it('is one without a mail server', async () => {
		vi.stubEnv('BP_SMTP_HOST', '');
		const email = freshEmail();
		expect(await signUp(jar(), email)).toEqual({ status: 303, location: '/' });
		expect(await account(email)).not.toBeNull();
	});

	it('is one with an invitation', async () => {
		const token = crypto.randomUUID();
		await prisma.invitation.create({
			data: {
				tokenHash: hashSessionToken(token),
				createdByUserId: administratorId,
				expiresAt: new Date(Date.now() + MINUTE)
			}
		});
		const email = freshEmail();
		const answer = await post(`/register?invite=${token}`, form.actions.default, jar(), {
			email,
			password: PASSWORD
		});
		expect(answer).toEqual({ status: 303, location: '/' });
		expect(mailsTo(email)).toHaveLength(0);
	});

	it('is one an administrator makes', async () => {
		const email = freshEmail();
		const browser = jar();
		const { createSession } = await import('$lib/server/auth');
		await createSession(administratorId, browser.cookies, null);
		const user = await readSessionUser(browser.values.get(SESSION_COOKIE));
		expect(await signUp(browser, email, { user })).toMatchObject({
			success: m.register_success_user_created()
		});
		expect(mailsTo(email)).toHaveLength(0);
	});
});
