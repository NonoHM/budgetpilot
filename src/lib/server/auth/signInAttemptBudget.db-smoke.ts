import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as OTPAuth from 'otpauth';
import { isActionFailure, isRedirect, type Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { hashPassword } from '$lib/server/auth';
import { MFA_PENDING_COOKIE } from '$lib/server/auth/mfaChallenge';
import {
	encryptTotpSecret,
	generateRecoveryCodes,
	generateTotpSecretBase32,
	hashRecoveryCode
} from '$lib/server/auth/totp';
import * as m from '$lib/paraglide/messages';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * The sign-in budget against a real engine: five failed guesses per 15 minutes, for the password
 * step and for the code step, whether the guesses arrive one after another or all at once.
 *
 * 1. A BURST. The limiter used to count the window's rows and write the attempt's own row only
 *    after the credential was judged, so every request of a concurrent burst read « under five »
 *    and reached the check (#714 names the race for imports). Each test sends BURST guesses at once
 *    through the real action and counts the answers that judged a credential: at most five may.
 * 2. THE ACCOUNT, at the code step. The code step was counted per challenge and per address, and
 *    every correct password opens a new challenge, so whoever knew the password could guess codes
 *    without bound by signing in again from another address. The budget is the account's.
 * 3. THE CALIBRATIONS, which held before the change and must hold after it: a sequential budget
 *    still refuses the sixth guess, a correct password inside the budget still signs in, and correct
 *    password steps cost nothing, so the owner signing in repeatedly is never refused.
 *
 * Every step is the REAL route action. Nothing here writes or counts a `LoginAttempt` row itself:
 * the figure is what the routes answered.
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

/** The budget the routes promise. Written here, not imported: a test that read it would follow it. */
const BUDGET = 5;
/** Three times the budget, so a race that lets the whole burst through cannot read as a near miss. */
const BURST = 15;

const PASSWORD = 'sign-in-budget-smoke-password';
const WRONG_PASSWORD = 'sign-in-budget-smoke-wrong-password';
const created: string[] = [];

const RUN_ID = crypto.randomUUID();
const RUN = `${RUN_ID.slice(0, 4)}:${RUN_ID.slice(4, 8)}`;
let addressCounter = 0;
/** One IPv6 /56 per call (the limiter's default prefix), inside 3fff::/20 (RFC 9637). */
function freshAddress(): string {
	addressCounter += 1;
	if (addressCounter > 0xfff) throw new Error('freshAddress: more calls than 3fff::/20 holds');
	return `3fff:${addressCounter.toString(16)}:${RUN}::1`;
}

interface Account {
	id: string;
	email: string;
	secret: string;
}

async function seedAccount(tag: string, totp: boolean): Promise<Account> {
	const secret = generateTotpSecretBase32();
	const email = `sign-in-budget-${tag}-${crypto.randomUUID()}@budgetpilot.invalid`;
	const user = await prisma.user.create({
		data: {
			email,
			passwordHash: await hashPassword(PASSWORD),
			...(totp ? { totpEnabled: true, totpSecretEncrypted: encryptTotpSecret(secret) } : {})
		},
		select: { id: true }
	});
	created.push(user.id);
	return { id: user.id, email, secret };
}

// db-smoke's `$env` is an empty stub, so the suite's fixture secrets are set here.
beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'e1'.repeat(32);
	env.TOTP_ENCRYPTION_KEY = 'f2'.repeat(32);
});

// Only the correct-code test pins the clock; every other test reads the real one.
afterEach(() => {
	vi.useRealTimers();
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

function jar(initial: Record<string, string> = {}) {
	const values = new Map(Object.entries(initial));
	const cookies = {
		get: (name: string) => values.get(name),
		set: (name: string, value: string) => void values.set(name, value),
		delete: (name: string) => void values.delete(name)
	} as unknown as Cookies;
	return { cookies, value: (name: string) => values.get(name) };
}

type Browser = ReturnType<typeof jar>;

/** What a route answered: the error sentence of a refusal, or where it redirected. */
type Answer = { error: string } | { redirect: string };

async function run(
	path: '/login' | '/login/verify-totp',
	browser: Browser,
	fields: Record<string, string>,
	address: string,
	forwardedFor?: string
): Promise<Answer> {
	const { actions } =
		path === '/login'
			? await import('../../../routes/login/+page.server')
			: await import('../../../routes/login/verify-totp/+page.server');
	const form = new FormData();
	for (const [key, value] of Object.entries(fields)) form.set(key, value);
	const handler = actions.default as unknown as (event: unknown) => Promise<unknown>;
	try {
		const answer = await handler(
			requestEvent({
				cookies: browser.cookies,
				getClientAddress: () => address,
				request: new Request(`http://localhost${path}`, {
					method: 'POST',
					body: form,
					headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor }
				}),
				setHeaders: () => undefined,
				locals: {},
				url: new URL(`http://localhost${path}`)
			})
		);
		// The handler is typed `unknown`, so the guard narrows `data` to `undefined`: the routes' own
		// failure shape is restated here.
		if (isActionFailure(answer))
			return { error: (answer.data as unknown as { error: string }).error };
		throw new Error(`${path} answered neither a refusal nor a redirect`);
	} catch (thrown) {
		if (!isRedirect(thrown)) throw thrown;
		return { redirect: thrown.location };
	}
}

const password = (account: Account, value: string, address: string) =>
	run('/login', jar(), { email: account.email, password: value }, address);

/** The password step with the right password: a browser left at the code step. */
async function passwordStep(account: Account, address: string): Promise<Browser> {
	const browser = jar();
	const answer = await run(
		'/login',
		browser,
		{ email: account.email, password: PASSWORD },
		address
	);
	expect(answer, 'the password step was refused').toHaveProperty('redirect');
	expect(browser.value(MFA_PENDING_COOKIE)).toBeDefined();
	return browser;
}

/** A six-digit code that is valid in no step the server accepts now (one step either side). */
function wrongCode(secret: string): string {
	const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
	const valid = new Set(
		[-1, 0, 1].map((offset) => totp.generate({ timestamp: Date.now() + offset * 30_000 }))
	);
	for (let candidate = 0; ; candidate += 1) {
		const code = candidate.toString().padStart(6, '0');
		if (!valid.has(code)) return code;
	}
}

/** How many answers judged a credential, rather than refusing for the budget. */
function judged(answers: Answer[], invalidSentence: string): number {
	return answers.filter((answer) => 'error' in answer && answer.error === invalidSentence).length;
}

describe('the password step', () => {
	it('lets at most five of a concurrent burst for one account reach the password check', async () => {
		const account = await seedAccount('burst-account', false);
		const answers = await Promise.all(
			Array.from({ length: BURST }, () => password(account, WRONG_PASSWORD, freshAddress()))
		);
		expect(judged(answers, m.login_error_invalid_credentials())).toBeLessThanOrEqual(BUDGET);
	});

	// The boundary that tells « at most five » from « none »: a fix refusing every burst would pass
	// the test above, and this one fails it.
	it('judges every guess of a concurrent burst of exactly five', async () => {
		const account = await seedAccount('burst-of-budget', false);
		const answers = await Promise.all(
			Array.from({ length: BUDGET }, () => password(account, WRONG_PASSWORD, freshAddress()))
		);
		expect(judged(answers, m.login_error_invalid_credentials())).toBe(BUDGET);
	});

	it('lets at most five of a concurrent burst from one address reach the password check', async () => {
		const address = freshAddress();
		const accounts = await Promise.all(
			Array.from({ length: BURST }, (_, index) => seedAccount(`burst-address-${index}`, false))
		);
		const answers = await Promise.all(
			accounts.map((account) => password(account, WRONG_PASSWORD, address))
		);
		expect(judged(answers, m.login_error_invalid_credentials())).toBeLessThanOrEqual(BUDGET);
	});

	it('refuses the sixth wrong password sent one after another (calibration)', async () => {
		const account = await seedAccount('sequential', false);
		const answers: Answer[] = [];
		for (let index = 0; index < BUDGET + 1; index += 1) {
			answers.push(await password(account, WRONG_PASSWORD, freshAddress()));
		}
		expect(answers.map((answer) => ('error' in answer ? answer.error : 'redirect'))).toEqual([
			...Array.from({ length: BUDGET }, () => m.login_error_invalid_credentials()),
			m.login_error_too_many_attempts()
		]);
	});

	it('signs in with the right password after four wrong ones (calibration)', async () => {
		const account = await seedAccount('inside-budget', false);
		for (let index = 0; index < BUDGET - 1; index += 1) {
			await password(account, WRONG_PASSWORD, freshAddress());
		}
		expect(await password(account, PASSWORD, freshAddress())).toHaveProperty('redirect');
	});

	it('never refuses the owner for signing in correctly, however often', async () => {
		const account = await seedAccount('owner-repeats', false);
		const address = freshAddress();
		for (let index = 0; index < BUDGET * 2; index += 1) {
			expect(await password(account, PASSWORD, address)).toHaveProperty('redirect');
		}
	});
});

describe('the code step', () => {
	it('lets at most five of a concurrent burst on one challenge reach the code check', async () => {
		const account = await seedAccount('code-burst', true);
		const browser = await passwordStep(account, freshAddress());
		const code = wrongCode(account.secret);
		const answers = await Promise.all(
			Array.from({ length: BURST }, () =>
				run('/login/verify-totp', browser, { code }, freshAddress())
			)
		);
		expect(judged(answers, m.mfa_verify_error_invalid_code())).toBeLessThanOrEqual(BUDGET);
	});

	it('counts wrong codes per account, so a new challenge from a new address does not reset them', async () => {
		const account = await seedAccount('code-account', true);
		const code = wrongCode(account.secret);
		for (let index = 0; index < BUDGET; index += 1) {
			const browser = await passwordStep(account, freshAddress());
			const answer = await run('/login/verify-totp', browser, { code }, freshAddress());
			expect(answer).toEqual({ error: m.mfa_verify_error_invalid_code() });
		}
		const browser = await passwordStep(account, freshAddress());
		expect(await run('/login/verify-totp', browser, { code }, freshAddress())).toEqual({
			error: m.mfa_verify_error_too_many_attempts()
		});
	});

	it('never refuses the owner for signing in with the right code, however often', async () => {
		const account = await seedAccount('code-owner-repeats', true);
		const address = freshAddress();
		const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(account.secret) });
		for (let index = 0; index < BUDGET + 1; index += 1) {
			const browser = await passwordStep(account, address);
			// Each step is spent once, so each sign-in is a period apart on a pinned clock.
			const at = Date.now() + index * 30_000;
			vi.setSystemTime(at);
			const answer = await run(
				'/login/verify-totp',
				browser,
				{ code: totp.generate({ timestamp: at }) },
				address
			);
			expect(answer, `sign-in ${index + 1} was refused`).toHaveProperty('redirect');
			expect((answer as { redirect: string }).redirect).not.toMatch(/^\/login/);
		}
	});

	it('still takes a recovery code once the account has spent its wrong codes (the owner’s way back in)', async () => {
		const account = await seedAccount('code-recovery-escape', true);
		const recovery = generateRecoveryCodes(1)[0];
		await prisma.recoveryCode.create({
			data: { userId: account.id, codeHash: await hashRecoveryCode(recovery) }
		});
		// ONE address throughout: the owner's own network, where the wrong codes also filled the
		// address counter. A recovery code counted on that same counter would be refused here.
		const address = freshAddress();
		const code = wrongCode(account.secret);
		for (let index = 0; index < BUDGET; index += 1) {
			const browser = await passwordStep(account, address);
			expect(await run('/login/verify-totp', browser, { code }, address)).toEqual({
				error: m.mfa_verify_error_invalid_code()
			});
		}
		const browser = await passwordStep(account, address);
		const answer = await run('/login/verify-totp', browser, { code: recovery }, address);
		expect(answer).toHaveProperty('redirect');
		expect((answer as { redirect: string }).redirect).not.toMatch(/^\/login/);
	});

	it('still takes the owner’s recovery code after someone else spent five wrong ones on their own sign-ins', async () => {
		const account = await seedAccount('recovery-escape-recovery', true);
		const recovery = generateRecoveryCodes(1)[0];
		await prisma.recoveryCode.create({
			data: { userId: account.id, codeHash: await hashRecoveryCode(recovery) }
		});
		for (let index = 0; index < BUDGET; index += 1) {
			const browser = await passwordStep(account, freshAddress());
			expect(
				await run('/login/verify-totp', browser, { code: 'ABCDE-12345' }, freshAddress())
			).toEqual({ error: m.mfa_verify_error_invalid_code() });
		}
		const browser = await passwordStep(account, freshAddress());
		const answer = await run('/login/verify-totp', browser, { code: recovery }, freshAddress());
		expect(answer).toHaveProperty('redirect');
		expect((answer as { redirect: string }).redirect).not.toMatch(/^\/login/);
	});

	it('refuses a sixth wrong recovery code from one address, whichever sign-in it comes from', async () => {
		const account = await seedAccount('recovery-address', true);
		const address = freshAddress();
		for (let index = 0; index < BUDGET; index += 1) {
			const browser = await passwordStep(account, freshAddress());
			expect(await run('/login/verify-totp', browser, { code: 'ABCDE-12345' }, address)).toEqual({
				error: m.mfa_verify_error_invalid_code()
			});
		}
		const browser = await passwordStep(account, freshAddress());
		expect(await run('/login/verify-totp', browser, { code: 'ABCDE-12345' }, address)).toEqual({
			error: m.mfa_verify_error_too_many_attempts()
		});
	});

	it('refuses the sixth wrong recovery code on one challenge sent one after another', async () => {
		const account = await seedAccount('recovery-sequential', true);
		const browser = await passwordStep(account, freshAddress());
		const answers: Answer[] = [];
		for (let index = 0; index < BUDGET + 1; index += 1) {
			answers.push(
				await run('/login/verify-totp', browser, { code: 'ABCDE-12345' }, freshAddress())
			);
		}
		expect(judged(answers, m.mfa_verify_error_invalid_code())).toBe(BUDGET);
		expect(answers.at(-1)).toEqual({ error: m.mfa_verify_error_too_many_attempts() });
	});

	it('does not count codes typed against a secret that no longer decrypts', async () => {
		const account = await seedAccount('code-unreadable', true);
		const browser = await passwordStep(account, freshAddress());
		// The key is read once per process, so the secret is made undecryptable instead: its last
		// characters (the authentication tag's end) changed, which no decryption accepts.
		const { totpSecretEncrypted } = await prisma.user.findUniqueOrThrow({
			where: { id: account.id },
			select: { totpSecretEncrypted: true }
		});
		const tail = totpSecretEncrypted!.slice(-4);
		await prisma.user.update({
			where: { id: account.id },
			data: {
				totpSecretEncrypted: totpSecretEncrypted!.slice(0, -4) + (tail === '0000' ? '1111' : '0000')
			}
		});
		const code = wrongCode(account.secret);
		for (let index = 0; index < BUDGET + 1; index += 1) {
			expect(await run('/login/verify-totp', browser, { code }, freshAddress())).toEqual({
				error: m.totp_error_secret_unreadable()
			});
		}
	});

	it('refuses the sixth wrong code on one challenge sent one after another (calibration)', async () => {
		const account = await seedAccount('code-sequential', true);
		const browser = await passwordStep(account, freshAddress());
		const code = wrongCode(account.secret);
		const answers: Answer[] = [];
		for (let index = 0; index < BUDGET + 1; index += 1) {
			answers.push(await run('/login/verify-totp', browser, { code }, freshAddress()));
		}
		expect(answers.at(-1)).toEqual({ error: m.mfa_verify_error_too_many_attempts() });
		expect(judged(answers, m.mfa_verify_error_invalid_code())).toBe(BUDGET);
	});
});

/**
 * 4. THE IDENTITY the budget counts (F5). The password step's budget is keyed on the posted email,
 *    and the account is found through the column's collation. On MySQL and MariaDB that collation
 *    (`utf8mb4_unicode_ci`) is accent-insensitive, so another spelling reached the same account and
 *    the same password check with a counter of its own: five guesses per spelling, without bound.
 *    Every stored email is `normalizeEmail` of what was registered, so the only spelling that may
 *    sign in is the stored one, byte for byte, and its counter is the account's.
 *
 *    The refusal separates « the variant signs in » (red) from « the variant is an unknown account »
 *    (green) only on an engine whose lookup resolves the variant; the premise test beside it pins
 *    which engines those are, so a collation change cannot turn the refusal test into a tautology.
 */
/**
 * A VISITOR WHOSE ADDRESS DID NOT SURVIVE THE PROXY (#1435). Docker forwards an IPv6 connection to
 * an IPv4-only network from the network's own gateway, so Caddy writes the gateway as the client, a
 * trusted address, and every IPv6 visitor arrives as one. Driven through the real header and the
 * real `TRUSTED_PROXIES`, which trusts the network both sit on as `docker-compose.proxy.yml` does.
 */
describe('visitors the proxy reports under one trusted address', () => {
	// A proxy address per test: the address is what these tests fill a counter of.
	let CADDY = '';
	let GATEWAY = '';
	beforeEach(() => {
		CADDY = freshAddress();
		GATEWAY = CADDY.replace(/::1$/, '::2');
		vi.stubEnv('TRUSTED_PROXIES', CADDY.replace(/::1$/, '::/64'));
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	const wrongPasswords = async (count: number, forwardedFor: string) => {
		for (let index = 0; index < count; index += 1) {
			await run(
				'/login',
				jar(),
				{ email: `nobody-${index}-${RUN_ID}@budgetpilot.invalid`, password: WRONG_PASSWORD },
				CADDY,
				forwardedFor
			);
		}
	};

	it('a stranger’s wrong passwords do not refuse a member their right one', async () => {
		const member = await seedAccount('hidden-address', false);
		await wrongPasswords(BUDGET * 2, GATEWAY);
		expect(
			await run('/login', jar(), { email: member.email, password: PASSWORD }, CADDY, GATEWAY)
		).toHaveProperty('redirect');
	});

	// Separates « the address counter is set aside » from « the limiter is »: one account keeps its
	// five guesses, whatever the address says.
	it('one account still has five guesses', async () => {
		const member = await seedAccount('hidden-address-account', false);
		const answers: Answer[] = [];
		for (let index = 0; index < BUDGET + 1; index += 1) {
			answers.push(
				await run(
					'/login',
					jar(),
					{ email: member.email, password: WRONG_PASSWORD },
					CADDY,
					GATEWAY
				)
			);
		}
		expect(judged(answers, m.login_error_invalid_credentials())).toBe(BUDGET);
		expect(answers.at(-1)).toEqual({ error: m.login_error_too_many_attempts() });
	});

	it('someone else’s wrong codes do not refuse a member their right one', async () => {
		const other = await seedAccount('hidden-code-other', true);
		const member = await seedAccount('hidden-code-member', true);
		const browser = await passwordStep(other, freshAddress());
		for (let index = 0; index < BUDGET; index += 1) {
			await run('/login/verify-totp', browser, { code: wrongCode(other.secret) }, CADDY, GATEWAY);
		}
		const own = await passwordStep(member, freshAddress());
		const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(member.secret) });
		expect(
			await run('/login/verify-totp', own, { code: totp.generate() }, CADDY, GATEWAY)
		).toHaveProperty('redirect');
	});

	// Each judged password is a bcrypt, and an invented email has a fresh counter every time: without
	// the address, only this stands between a stranger and every thread that checks passwords.
	it('at most two passwords are checked at once, and the next one is free again', async () => {
		const answers = await Promise.all(
			Array.from({ length: BURST }, (_, index) =>
				run(
					'/login',
					jar(),
					{ email: `burst-${index}-${RUN_ID}@budgetpilot.invalid`, password: WRONG_PASSWORD },
					CADDY,
					GATEWAY
				)
			)
		);
		expect(judged(answers, m.login_error_invalid_credentials())).toBe(2);
		const member = await seedAccount('hidden-after-burst', false);
		expect(
			await run('/login', jar(), { email: member.email, password: PASSWORD }, CADDY, GATEWAY)
		).toHaveProperty('redirect');
	});

	// Separates « a visitor with an address of its own » from « any request through the proxy ».
	it('a visitor whose address did arrive is still counted by it', async () => {
		const member = await seedAccount('visible-address', false);
		const visitor = freshAddress();
		await wrongPasswords(BUDGET, visitor);
		expect(
			await run('/login', jar(), { email: member.email, password: PASSWORD }, CADDY, visitor)
		).toEqual({ error: m.login_error_too_many_attempts() });
	});

	// By choice: a recovery code is counted per sign-in, and each right password opens a new one, so
	// without the address its guesses would have no bound at all.
	it('recovery codes stay bounded by the shared address', async () => {
		const account = await seedAccount('hidden-recovery', true);
		for (let index = 0; index < BUDGET; index += 1) {
			const browser = await passwordStep(account, freshAddress());
			await run('/login/verify-totp', browser, { code: 'ABCDE-12345' }, CADDY, GATEWAY);
		}
		const browser = await passwordStep(account, freshAddress());
		expect(
			await run('/login/verify-totp', browser, { code: 'ABCDE-12345' }, CADDY, GATEWAY)
		).toEqual({ error: m.mfa_verify_error_too_many_attempts() });
	});
});

describe('the identity the password step counts', () => {
	/** An accented spelling `utf8mb4_unicode_ci` compares equal to the stored ASCII one. */
	const variantOf = (email: string) => email.replace('e', 'é');

	it('resolves an accented spelling to the account only on MySQL and MariaDB', async () => {
		const account = await seedAccount('identity-premise', false);
		const found = await prisma.user.findUnique({
			where: { email: variantOf(account.email) },
			select: { id: true }
		});
		expect(found?.id ?? null).toBe(process.env.DATABASE_PROVIDER === 'mysql' ? account.id : null);
	});

	it('refuses the right password under a spelling the account was not registered with', async () => {
		const account = await seedAccount('identity-variant', false);
		const answer = await run(
			'/login',
			jar(),
			{ email: variantOf(account.email), password: PASSWORD },
			freshAddress()
		);
		expect(answer).toEqual({ error: m.login_error_invalid_credentials() });
	});
});
