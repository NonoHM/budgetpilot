import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRedirect, type Cookies } from '@sveltejs/kit';
import * as OTPAuth from 'otpauth';
import { env } from '$env/dynamic/private';
import * as m from '$lib/paraglide/messages';
import { createSession, hashPassword, readSessionUser, SESSION_COOKIE } from '$lib/server/auth';
import { encryptTotpSecret, generateTotpSecretBase32 } from '$lib/server/auth/totp';
import { prisma } from '$lib/server/db';
import { holdStoredSettings } from '$lib/server/env/instanceSettings';
import { startSmtpServer, type SmtpServer } from '$lib/server/mail/smtpServer.testing';
import { requestEvent } from '$lib/testing/requestEvent';
import { signResetLink } from './passwordReset';
import { sendSecurityNotice } from './securityNotice';
import { logServerResets } from './serverResets';
import { setTemporaryPassword, temporaryPasswordEndsAt } from './temporaryPassword';
import { resetTwoFactor } from './twoFactorReset';

/**
 * #2031 against a real engine and a real SMTP socket: each change is made by the route action, or by
 * the function the server command calls, and what is judged is the mail that arrives.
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

const PASSWORD = 'security-notice-smoke-old';
const CHOSEN = 'security-notice-smoke-chosen';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0';
const CHROME =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
const LINUX_FIREFOX = { browser: 'firefox', os: 'linux', network: null } as const;
/** Long enough for a mail to have arrived, for the tests that expect none. */
const QUIET_MS = 300;
const created: string[] = [];
let smtp: SmtpServer;
/** One for every account, since making it is what takes the time. */
let passwordHash: string;

beforeAll(async () => {
	env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);
	passwordHash = await hashPassword(PASSWORD);
	smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
});
beforeEach(() => {
	vi.stubEnv('ORIGIN', 'https://budget.example.test');
	vi.stubEnv('BP_SMTP_HOST', '127.0.0.1');
	vi.stubEnv('BP_SMTP_PORT', String(smtp.port));
	vi.stubEnv('BP_SMTP_SECURITY', 'off');
	vi.stubEnv('BP_SMTP_FROM', 'budget@budgetpilot.invalid');
	smtp.messages.length = 0;
});
afterEach(() => {
	vi.unstubAllEnvs();
	holdStoredSettings([]);
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
	await smtp.close();
});

async function seed(data: Record<string, unknown> = {}) {
	const user = await prisma.user.create({
		data: {
			email: `security-notice-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash,
			...data
		}
	});
	created.push(user.id);
	return user;
}

function jar() {
	const values = new Map<string, string>();
	return {
		get: (name: string) => values.get(name),
		set: (name: string, value: string) => void values.set(name, value),
		delete: (name: string) => void values.delete(name)
	} as unknown as Cookies;
}

async function signedIn(userId: string) {
	const cookies = jar();
	await createSession(userId, cookies, LINUX_FIREFOX);
	return cookies;
}

const freshAddress = () => {
	const id = crypto.randomUUID();
	return `2001:${id.slice(9, 13)}:${id.slice(14, 18)}:${id.slice(19, 23)}::1`;
};

async function post(
	route: { actions: Record<string, unknown> },
	action: string,
	fields: Record<string, string>,
	{ session = jar(), userAgent = FIREFOX } = {}
) {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	const ip = freshAddress();
	try {
		return await (route.actions[action] as (event: unknown) => Promise<unknown>)(
			requestEvent({
				cookies: session,
				getClientAddress: () => ip,
				request: new Request('http://localhost/', {
					method: 'POST',
					body,
					headers: { 'user-agent': userAgent }
				}),
				locals: { user: await readSessionUser(session.get(SESSION_COOKIE) ?? '') }
			})
		);
	} catch (thrown) {
		if (!isRedirect(thrown)) throw thrown;
		return { location: thrown.location };
	}
}

const loginRoute = () => import('../../../routes/login/+page.server');
const codeRoute = () => import('../../../routes/login/verify-totp/+page.server');
const settingsRoute = () => import('../../../routes/settings/+page.server');
const forcedRoute = () => import('../../../routes/force-password-change/+page.server');
const resetRoute = () => import('../../../routes/reset-password/+page.server');
const adminRoute = () => import('../../../routes/admin/+page.server');

const signIn = async (email: string, userAgent: string, password = PASSWORD) =>
	post(await loginRoute(), 'default', { email, password }, { userAgent });

const codeOf = (secret: string) =>
	new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();
const twoFactor = (secret: string) => ({
	totpEnabled: true,
	totpSecretEncrypted: encryptTotpSecret(secret)
});

/** What a mail says, out of the encodings it travels in. */
function read(message: string) {
	const [head, ...rest] = message.replace(/\r\n/g, '\n').split('\n\n');
	const bytes = (quoted: string) =>
		Buffer.from(
			quoted.replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
			'latin1'
		).toString('utf8');
	const header = (name: string) =>
		new RegExp(`^${name}:(.*(?:\n[ \t].*)*)`, 'm')
			.exec(head)?.[1]
			.replace(/\n[ \t]/g, ' ')
			.trim() ?? '';
	return {
		to: header('To'),
		subject: header('Subject')
			.replace(/\?= =\?/g, '?==?')
			.replace(/=\?UTF-8\?Q\?(.*?)\?=/gi, (_, words) => bytes(words.replace(/_/g, ' ')))
			.replace(/=\?UTF-8\?B\?(.*?)\?=/gi, (_, words) => Buffer.from(words, 'base64').toString()),
		text: bytes(rest.join('\n\n').replace(/=\n/g, ''))
	};
}

/** The one mail that arrived since the test began, or since the last call. */
async function mail() {
	await expect.poll(() => smtp.messages.length, { timeout: 5000 }).toBeGreaterThan(0);
	await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
	expect(smtp.messages).toHaveLength(1);
	return read(smtp.messages.pop()!);
}
async function noMail() {
	await noMore(0);
}
async function noMore(count: number) {
	await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
	expect(smtp.messages).toHaveLength(count);
}

const WHEN = /\n(?:On|Le) \d{1,2} \S+ \d{4}|\n(?:On|Le) \S+ \d{1,2}, \d{4}/;

/** Each change of how an account signs in, made where the app makes it. */
const CHANGES: Record<
	string,
	{ make: () => Promise<{ email: string }>; what: () => string; advice: () => string; own: boolean }
> = {
	'the password, in the settings': {
		make: async () => {
			const user = await seed();
			await post(
				await settingsRoute(),
				'changePassword',
				{ currentPassword: PASSWORD, newPassword: CHOSEN, confirmPassword: CHOSEN },
				{ session: await signedIn(user.id) }
			);
			return user;
		},
		what: m.settings_activity_password_changed,
		advice: m.security_notice_forgotten,
		own: true
	},
	'the password, in place of a temporary one': {
		make: async () => {
			const user = await seed({
				forcePasswordChange: true,
				temporaryPasswordExpiresAt: temporaryPasswordEndsAt(1)
			});
			await post(
				await forcedRoute(),
				'default',
				{ newPassword: CHOSEN, confirmPassword: CHOSEN },
				{ session: await signedIn(user.id) }
			);
			return user;
		},
		what: m.settings_activity_password_changed,
		advice: m.security_notice_forgotten,
		own: true
	},
	'the password, by a link': {
		make: async () => {
			const user = await seed();
			await post(await resetRoute(), 'reset', {
				token: signResetLink(user, new Date()),
				newPassword: CHOSEN,
				confirmPassword: CHOSEN
			});
			return user;
		},
		what: m.settings_activity_password_reset_by_mail,
		advice: m.security_notice_mailbox,
		own: true
	},
	'the password, by an administrator': {
		make: async () => {
			const [admin, user] = [await seed({ role: 'ADMIN' }), await seed()];
			await post(
				await adminRoute(),
				'resetPassword',
				{ targetUserId: user.id, currentPassword: PASSWORD },
				{ session: await signedIn(admin.id) }
			);
			return user;
		},
		what: m.settings_activity_password_reset_by_admin,
		advice: m.security_notice_ask_admin,
		own: false
	},
	'the password, on the server': {
		make: async () => {
			const user = await seed();
			const reset = { passwordHash: 'x', expiresAt: temporaryPasswordEndsAt(1) };
			await prisma.$transaction((tx) =>
				setTemporaryPassword(tx, user.id, reset, 'password_reset_on_server')
			);
			await logServerResets();
			return user;
		},
		what: m.settings_activity_password_reset_on_server,
		advice: m.security_notice_ask_operator,
		own: false
	},
	// To the address left behind, the one `seed` returned (#2030).
	'the address': {
		make: async () => {
			const user = await seed();
			const browser = { session: await signedIn(user.id) };
			const newEmail = `security-notice-${crypto.randomUUID()}@budgetpilot.invalid`;
			await post(
				await settingsRoute(),
				'changeEmail',
				{ newEmail, currentPassword: PASSWORD },
				browser
			);
			const emailCode = /\d{6}/.exec((await mail()).text)![0];
			await post(await settingsRoute(), 'confirmEmail', { emailCode }, browser);
			return user;
		},
		what: m.settings_activity_email_changed,
		advice: m.security_notice_ask_reset,
		own: true
	},
	'two-factor, turned on': {
		make: async () => {
			const [user, secretBase32] = [await seed(), generateTotpSecretBase32()];
			await post(
				await settingsRoute(),
				'confirmTotpSetup',
				{ secretBase32, currentPassword: PASSWORD, code: codeOf(secretBase32) },
				{ session: await signedIn(user.id) }
			);
			return user;
		},
		what: m.settings_activity_two_factor_enabled,
		advice: m.security_notice_two_factor,
		own: true
	},
	'two-factor, turned on because the instance requires it': {
		make: async () => {
			vi.stubEnv('BP_REQUIRE_TWO_FACTOR', 'everyone');
			const [user, secretBase32] = [await seed(), generateTotpSecretBase32()];
			await post(
				await import('../../../routes/two-factor-setup/+page.server'),
				'default',
				{ secretBase32, currentPassword: PASSWORD, code: codeOf(secretBase32) },
				{ session: await signedIn(user.id) }
			);
			return user;
		},
		what: m.settings_activity_two_factor_enabled,
		advice: m.security_notice_two_factor,
		own: true
	},
	'two-factor, on another device': {
		make: async () => {
			const [old, secretBase32] = [generateTotpSecretBase32(), generateTotpSecretBase32()];
			const user = await seed(twoFactor(old));
			await post(
				await settingsRoute(),
				'replaceTotp',
				{
					secretBase32,
					currentPassword: PASSWORD,
					code: codeOf(old),
					newCode: codeOf(secretBase32)
				},
				{ session: await signedIn(user.id) }
			);
			return user;
		},
		what: m.settings_activity_two_factor_replaced,
		advice: m.security_notice_two_factor,
		own: true
	},
	'two-factor, turned off': {
		make: async () => {
			const secret = generateTotpSecretBase32();
			const user = await seed(twoFactor(secret));
			await post(
				await settingsRoute(),
				'disableTotp',
				{ currentPassword: PASSWORD, code: codeOf(secret) },
				{ session: await signedIn(user.id) }
			);
			return user;
		},
		what: m.settings_activity_two_factor_disabled,
		advice: m.security_notice_change_password,
		own: true
	},
	'two-factor, removed on the server': {
		make: async () => {
			const user = await seed(twoFactor(generateTotpSecretBase32()));
			await prisma.$transaction((tx) => resetTwoFactor(tx, user.id));
			await logServerResets();
			return user;
		},
		what: m.settings_activity_two_factor_reset_on_server,
		advice: m.security_notice_ask_operator,
		own: false
	}
};

describe('a change of how an account signs in', () => {
	it.each(Object.entries(CHANGES))(
		'%s: its address is told once, with no link',
		async (_, change) => {
			const { email } = await change.make();
			const { to, subject, text } = await mail();

			expect(to).toBe(email);
			expect(subject).toBe(m.security_notice_subject({ what: change.what() }));
			expect(text.startsWith(`${change.what()}.\n`)).toBe(true);
			expect(text).toMatch(WHEN);
			expect(text).toContain(' UTC');
			// Whose browser it was, only when it was the member's own request.
			expect(text.includes('Firefox')).toBe(change.own);
			expect(text.trimEnd().endsWith(change.advice())).toBe(true);
			expect(text).not.toMatch(/https?:|www\.|budget\.example/);
			// Never what the mail is there to protect, nor where the request came from.
			for (const kept of [PASSWORD, CHOSEN, '2001:']) expect(text).not.toContain(kept);
		}
	);

	it.each([
		['the password, in the settings', m.security_notice_ask_reset],
		['two-factor, turned on', m.security_notice_two_factor_ask]
	])('%s: names somebody who can undo it where no link can be sent', async (change, advice) => {
		vi.stubEnv('BP_PASSWORD_RESET_MAIL', 'off');
		await CHANGES[change].make();
		const { text } = await mail();
		expect(text.trimEnd().endsWith(advice())).toBe(true);
		// A sole administrator has no other one to ask.
		expect(text).toContain('the person who runs the server');
	});

	it('made by somebody else, is told in the language of the alerts of the member', async () => {
		const user = await seed({
			alertPush: {
				create: { topicSeed: 'seed', locale: 'fr', details: false, primed: false, failures: 0 }
			}
		});
		const reset = { passwordHash: 'x', expiresAt: temporaryPasswordEndsAt(1) };
		await prisma.$transaction((tx) =>
			setTemporaryPassword(tx, user.id, reset, 'password_reset_on_server')
		);
		await logServerResets();
		const locale = 'fr';
		expect((await mail()).subject).toBe(
			m.security_notice_subject(
				{ what: m.settings_activity_password_reset_on_server({}, { locale }) },
				{ locale }
			)
		);
	});

	it('refused, is not told', async () => {
		const user = await seed();
		await post(
			await settingsRoute(),
			'changePassword',
			{ currentPassword: 'not it', newPassword: CHOSEN, confirmPassword: CHOSEN },
			{ session: await signedIn(user.id) }
		);
		await noMail();
	});
});

describe('a sign-in', () => {
	it('is told from a browser the account never used, and not again from that one', async () => {
		const user = await seed();
		await signedIn(user.id);

		await signIn(user.email, FIREFOX);
		await noMail();

		await signIn(user.email, CHROME);
		const { to, subject, text } = await mail();
		expect([to, subject]).toEqual([
			user.email,
			m.security_notice_subject({ what: m.security_notice_sign_in() })
		]);
		expect(text).toContain('Chrome');
		expect(text).toContain('Windows');
		expect(text.trimEnd().endsWith(m.security_notice_change_password())).toBe(true);

		await signIn(user.email, CHROME);
		await noMail();

		// The same browser on another system is another one.
		await signIn(user.email, FIREFOX.replace('X11; Linux x86_64', 'Windows NT 10.0; Win64; x64'));
		expect((await mail()).text).toContain('Firefox');
	});

	it('is told once the code is given, not at the password', async () => {
		const secret = generateTotpSecretBase32();
		const user = await seed(twoFactor(secret));
		await signedIn(user.id);
		const cookies = jar();
		const browser = { session: cookies, userAgent: CHROME };
		await post(await loginRoute(), 'default', { email: user.email, password: PASSWORD }, browser);
		await noMail();
		await post(await codeRoute(), 'default', { code: codeOf(secret) }, browser);
		expect((await mail()).subject).toContain(m.security_notice_sign_in());
	});

	it('is told when the only earlier ones are past what the activity keeps, or say no browser', async () => {
		const user = await seed();
		const day = 24 * 60 * 60 * 1000;
		const earlier = { userId: user.id, kind: 'sign_in', ...LINUX_FIREFOX };
		await prisma.securityEvent.createMany({
			data: [
				{ ...earlier, occurredAt: new Date(Date.now() - 181 * day), originVaries: false },
				{ ...earlier, occurredAt: new Date(Date.now() - day), originVaries: null }
			]
		});
		await signIn(user.email, FIREFOX);
		expect((await mail()).subject).toContain(m.security_notice_sign_in());
	});

	it("is compared with the account's own, never another member's", async () => {
		await signedIn((await seed()).id);
		const user = await seed();
		await signIn(user.email, FIREFOX);
		expect((await mail()).to).toBe(user.email);
	});
});

// An account can be opened at a stranger's address, and change its password all day.
describe('a mailbox that is not theirs to fill', () => {
	const tell = (
		to: string,
		kind: 'sign_in' | 'password_changed',
		origin: typeof LINUX_FIREFOX | null
	) => sendSecurityNotice({ to, kind, locale: 'en', origin });
	const arrived = async (count: number) => {
		await expect.poll(() => smtp.messages.length, { timeout: 5000 }).toBe(count);
		await noMore(count);
	};

	it('gets 20 mails a day of changes, sign-ins counted apart, whatever the account', async () => {
		const to = `${crypto.randomUUID()}@budgetpilot.invalid`;
		for (let i = 0; i < 20; i++) tell(to, 'password_changed', LINUX_FIREFOX);
		await arrived(20);
		tell(to.toUpperCase(), 'password_changed', LINUX_FIREFOX);
		await arrived(20);
		tell(to, 'sign_in', LINUX_FIREFOX);
		await arrived(21);
		// Somebody else's reset is always told.
		tell(to, 'password_changed', null);
		await arrived(22);
	});

	it('gets those 20, no more and no fewer, when they all leave at once', async () => {
		const to = `${crypto.randomUUID()}@budgetpilot.invalid`;
		for (let i = 0; i < 40; i++) tell(to, 'sign_in', LINUX_FIREFOX);
		await arrived(20);
	});
});

describe('what the mail can never do', () => {
	it.each(
		Object.entries({
			'hangs up': { hangsUpAt: 'DATA' },
			'never answers': { answers: { GREETING: '' } }
		})
	)('a server that %s neither stops nor delays the change', async (_, script) => {
		const broken = await startSmtpServer(
			{ key: '', cert: '' },
			{ offersStartTls: false, ...script }
		);
		try {
			vi.stubEnv('BP_SMTP_PORT', String(broken.port));
			const user = await seed();
			const cookies = await signedIn(user.id);
			const answer = (await post(
				await settingsRoute(),
				'changePassword',
				{ currentPassword: PASSWORD, newPassword: CHOSEN, confirmPassword: CHOSEN },
				{ session: cookies }
			)) as { passwordSuccess?: string };
			expect(answer.passwordSuccess).toBeTruthy();
			// Still open: the answer came before the mail server had said its last word.
			if ('answers' in script) await expect.poll(broken.open).toBe(1);
			const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
			expect(passwordHash).not.toBe(user.passwordHash);
		} finally {
			await broken.close();
		}
	});

	it.each(
		Object.entries<() => void>({
			'no mail server': () => vi.stubEnv('BP_SMTP_HOST', ''),
			'turned off in .env': () => vi.stubEnv('BP_SECURITY_MAIL', 'off'),
			'turned off in Admin': () => holdStoredSettings([{ name: 'BP_SECURITY_MAIL', value: 'off' }])
		})
	)('%s: the change is made, and nothing leaves', async (_, close) => {
		close();
		for (const which of [
			'the password, in the settings',
			'the password, on the server',
			'the password, by a link'
		]) {
			if (which === 'the password, by a link' && !process.env.BP_SMTP_HOST) continue;
			const { email } = await CHANGES[which].make();
			const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { email } });
			expect(passwordHash === 'x' || (await hashedFrom(CHOSEN, passwordHash))).toBe(true);
		}
		await noMail();
	});
});

describe('the mails turned off in Admin', () => {
	const settingsPage = () =>
		import('../../../routes/admin/settings/[[category=adminSettings]]/+page.server');
	const turn = async (
		administrator: { id: string },
		value: 'on' | 'off',
		currentPassword = PASSWORD
	) =>
		post(
			await settingsPage(),
			'saveSecuritySetting',
			{ name: 'BP_SECURITY_MAIL', value, currentPassword },
			{ session: await signedIn(administrator.id) }
		);
	const told = () => smtp.messages.map(read);
	afterEach(() => prisma.instanceSetting.deleteMany({ where: { name: 'BP_SECURITY_MAIL' } }));

	it('are told to every administrator, each in their language, and to no member', async () => {
		const [thief, other, member] = [
			await seed({ role: 'ADMIN' }),
			await seed({
				role: 'ADMIN',
				alertPush: {
					create: { topicSeed: 'seed', locale: 'fr', details: false, primed: false, failures: 0 }
				}
			}),
			await seed()
		];
		expect(await turn(thief, 'off')).toMatchObject({ settingSaved: 'BP_SECURITY_MAIL' });
		await expect
			.poll(() => told().map(({ to }) => to), { timeout: 5000 })
			.toEqual(expect.arrayContaining([thief.email, other.email]));
		await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
		const mails = told();
		expect(mails.filter(({ to }) => to === other.email)).toHaveLength(1);
		expect(mails.some(({ to }) => to === member.email || to.startsWith('local-backfill'))).toBe(
			false
		);
		const locale = 'fr';
		const { subject, text } = mails.find(({ to }) => to === other.email)!;
		expect(subject).toBe(
			m.security_notice_subject({ what: m.security_notice_mails_off({}, { locale }) }, { locale })
		);
		expect(text).toMatch(WHEN);
		expect(text.trimEnd().endsWith(m.security_notice_turn_back_on({}, { locale }))).toBe(true);

		// Off already, then on again: nothing to say.
		smtp.messages.length = 0;
		await turn(thief, 'off');
		await turn(thief, 'on');
		await noMail();
	});

	it('send nothing when the change is refused', async () => {
		const administrator = await seed({ role: 'ADMIN' });
		expect(await turn(administrator, 'off', 'not it')).toMatchObject({ status: 400 });
		await noMail();
	});
});

const hashedFrom = async (password: string, hash: string) =>
	(await import('$lib/server/auth')).verifyPassword(password, hash);
