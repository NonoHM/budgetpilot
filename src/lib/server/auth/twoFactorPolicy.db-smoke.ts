import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as OTPAuth from 'otpauth';
import { isRedirect, type Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import {
	createSession,
	hashPassword,
	readSessionUser,
	SESSION_COOKIE,
	type AuthUser
} from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { createAccessToken, isAccessTokenLive, verifyAccessToken } from './accessTokens';
import {
	decryptTotpSecret,
	encryptTotpSecret,
	generateRecoveryCodes,
	generateTotpSecretBase32,
	hashRecoveryCode
} from './totp';
import { needsTwoFactorSetup } from './twoFactorPolicy';

/**
 * #1740 against a real engine: whom the requirement holds back, by session and by access token, and
 * the whole way from the setup page to a new device.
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

env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
env.TOTP_ENCRYPTION_KEY = 'f6'.repeat(32);

const PASSWORD = 'two-factor-policy-smoke';
const created: string[] = [];
let address = 0;

afterEach(() => void vi.unstubAllEnvs());
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

const required = (value: string) => vi.stubEnv('BP_REQUIRE_TWO_FACTOR', value);

async function seed(over: { role?: 'ADMIN' | 'USER'; totpEnabled?: boolean } = {}) {
	const { id } = await prisma.user.create({
		data: {
			email: `two-factor-policy-${randomUUID()}@budgetpilot.invalid`,
			passwordHash: await hashPassword(PASSWORD),
			...over
		},
		select: { id: true }
	});
	created.push(id);
	return id;
}

/** One browser: its cookie follows the rotations. */
async function browser(userId: string) {
	let token = '';
	const cookies = {
		get: (name: string) => (name === SESSION_COOKIE ? token : undefined),
		set: (name: string, value: string) => {
			if (name === SESSION_COOKIE) token = value;
		},
		delete: () => {}
	} as unknown as Cookies;
	await createSession(userId, cookies, null);
	return { cookies, user: () => readSessionUser(token) };
}

type Browser = Awaited<ReturnType<typeof browser>>;
type Answer = {
	status?: number;
	redirect?: string;
	data?: { totpSetupError?: string; offer?: { secretBase32: string } };
	recoveryCodes?: string[];
	offer?: { secretBase32: string };
};

async function call(run: unknown, from: Browser, fields?: Record<string, string>): Promise<Answer> {
	const form = new FormData();
	for (const [name, value] of Object.entries(fields ?? {})) form.set(name, value);
	address += 1;
	const event = requestEvent({
		cookies: from.cookies,
		getClientAddress: () => `203.0.113.${address}`,
		request: new Request('http://localhost/', fields ? { method: 'POST', body: form } : undefined),
		locals: { user: await from.user() }
	});
	try {
		return (await (run as (event: unknown) => Promise<unknown>)(event)) as Answer;
	} catch (thrown) {
		if (isRedirect(thrown)) return { redirect: thrown.location };
		throw thrown;
	}
}

const codeOf = (secret: string, step = 0) =>
	new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate({
		timestamp: Date.now() + step * 30_000
	});

const setup = await import('../../../routes/two-factor-setup/+page.server');
const settings = await import('../../../routes/settings/+page.server');

describe('whom the requirement holds back', () => {
	const EXPECTED: [string, 'ADMIN' | 'USER', boolean, boolean][] = [
		['off', 'ADMIN', false, false],
		['off', 'USER', false, false],
		['admins', 'ADMIN', false, true],
		['admins', 'ADMIN', true, false],
		['admins', 'USER', false, false],
		['everyone', 'ADMIN', false, true],
		['everyone', 'USER', false, true],
		['everyone', 'USER', true, false]
	];

	// The rule is written twice, for a row in hand and for a query: here they must agree.
	it.each(EXPECTED)('%s, %s, two-factor %s: held %s', async (value, role, totpEnabled, held) => {
		const id = await seed({ role, totpEnabled });
		const token = await prisma.$transaction((tx) =>
			createAccessToken(tx, id, { name: 'script', days: 90, scopes: ['accounts:read'] })
		);
		required(value);

		const verdict = await verifyAccessToken(token.token);
		const user = (await (await browser(id)).user()) as AuthUser;

		expect({
			session: needsTwoFactorSetup(user),
			token: verdict.ok ? null : verdict.reason,
			tokenWrites: await isAccessTokenLive(prisma, { userId: id, tokenId: token.id })
		}).toEqual({
			session: held,
			token: held ? 'two_factor_required' : null,
			tokenWrites: !held
		});
	});
});

describe('the setup page', () => {
	it('turns two-factor on with the password and a code, and answers the ten recovery codes', async () => {
		required('everyone');
		const id = await seed();
		const [here, elsewhere] = [await browser(id), await browser(id)];

		const offered = await call(setup.load, here);
		const secret = offered.offer!.secretBase32;
		const wrong = await call(setup.actions.default, here, {
			secretBase32: secret,
			[REAUTH_FIELDS.password]: 'not it',
			[REAUTH_FIELDS.code]: codeOf(secret)
		});
		expect(wrong).toMatchObject({
			status: 400,
			data: { offer: { secretBase32: secret } }
		});
		expect(needsTwoFactorSetup((await here.user())!)).toBe(true);

		const done = await call(setup.actions.default, here, {
			secretBase32: secret,
			[REAUTH_FIELDS.password]: PASSWORD,
			[REAUTH_FIELDS.code]: codeOf(secret)
		});
		expect(done.recoveryCodes).toHaveLength(10);
		expect(await prisma.recoveryCode.count({ where: { userId: id } })).toBe(10);
		expect(needsTwoFactorSetup((await here.user())!)).toBe(false);
		expect(await elsewhere.user()).toBeNull();
		// Sent again by a refresh, it goes to the app and replaces nothing.
		expect(await call(setup.actions.default, here, { secretBase32: secret })).toEqual({
			redirect: '/'
		});
		expect(await call(setup.load, here)).toEqual({ redirect: '/' });
	});

	it('is not for a member the instance asks nothing of', async () => {
		required('admins');
		const here = await browser(await seed());
		expect(await call(setup.load, here)).toEqual({ redirect: '/' });
		expect(await call(setup.actions.default, here, { secretBase32: 'x' })).toEqual({
			redirect: '/'
		});
	});
});

// Turned off and then set up, the account would rest on its password alone in between, and whoever
// held that password could enrol a device of their own (the security review on #1740).
describe('while it is required, in Settings', () => {
	async function enrolled() {
		const [secret, [code]] = [generateTotpSecretBase32(), generateRecoveryCodes()];
		const id = await seed();
		await prisma.user.update({
			where: { id },
			data: {
				totpEnabled: true,
				totpSecretEncrypted: encryptTotpSecret(secret),
				recoveryCodes: { create: { codeHash: await hashRecoveryCode(code) } }
			}
		});
		required('everyone');
		const factor = () =>
			prisma.user.findUniqueOrThrow({
				where: { id },
				select: {
					totpEnabled: true,
					totpSecretEncrypted: true,
					recoveryCodes: { select: { usedAt: true } }
				}
			});
		return { id, secret, code, here: await browser(id), factor };
	}

	it('it is not turned off, and no recovery code is spent on asking', async () => {
		const { code, here, factor } = await enrolled();
		const before = await factor();
		const answer = await call(settings.actions.disableTotp, here, {
			[REAUTH_FIELDS.password]: PASSWORD,
			[REAUTH_FIELDS.code]: code
		});
		expect(answer.status).toBe(409);
		expect(await factor()).toEqual(before);
	});

	it.each(['the app', 'a recovery code'])(
		'it is replaced in one step, with the password and %s',
		async (proof) => {
			const { id, secret, code, here, factor } = await enrolled();
			const elsewhere = await browser(id);
			const next = generateTotpSecretBase32();
			const post = (over: Record<string, string>) =>
				call(settings.actions.replaceTotp, here, {
					secretBase32: next,
					[REAUTH_FIELDS.password]: PASSWORD,
					[REAUTH_FIELDS.code]: proof === 'the app' ? codeOf(secret) : code,
					newCode: codeOf(next),
					...over
				});

			// The new app's code is judged first: a mistake there spends nothing of the old factor.
			const before = await factor();
			expect((await post({ newCode: codeOf(secret) })).status).toBe(400);
			expect(await factor()).toEqual(before);

			const done = await post({});
			expect(done.recoveryCodes).toHaveLength(10);
			const after = await factor();
			expect([after.totpEnabled, decryptTotpSecret(after.totpSecretEncrypted!)]).toEqual([
				true,
				next
			]);
			expect(after.recoveryCodes).toEqual(Array(10).fill({ usedAt: null }));
			expect(await elsewhere.user()).toBeNull();
			expect((await here.user())!.totpEnabled).toBe(true);
		}
	);

	it('the old factor is asked for: the password and the new code replace nothing', async () => {
		const { here, factor } = await enrolled();
		const before = await factor();
		const next = generateTotpSecretBase32();
		const answer = await call(settings.actions.replaceTotp, here, {
			secretBase32: next,
			[REAUTH_FIELDS.password]: PASSWORD,
			[REAUTH_FIELDS.code]: codeOf(next),
			newCode: codeOf(next)
		});
		expect(answer.status).toBe(400);
		expect(await factor()).toEqual(before);
	});
});
