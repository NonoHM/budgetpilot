import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import { BACKFILL_USER_EMAIL } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { logUserPseudonym } from '$lib/server/logging/pseudonym';
import { logServerResets } from './serverResets';

/**
 * #155 against a real engine: `scripts/reset-two-factor.mjs`, the way back in for a member who lost
 * their phone and their recovery codes. What it shares with `reset-password.mjs` (the prompt, the
 * placeholder, the database it opens) is `passwordResetCommand.db-smoke.ts`'s.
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

const written = vi.hoisted(() => ({ events: [] as { event: string; attributes: object }[] }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: { event: string; attributes: object }) => void written.events.push(event)
}));

const SCRIPT = resolve(import.meta.dirname, '../../../../scripts/reset-two-factor.mjs');
const created: string[] = [];

afterEach(() => {
	written.events.length = 0;
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

function run(input: string, args: string[] = []) {
	const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
		input,
		env: {
			PATH: process.env.PATH,
			DATABASE_PROVIDER: process.env.DATABASE_PROVIDER,
			DATABASE_URL: process.env.DATABASE_URL
		},
		encoding: 'utf8',
		timeout: 60_000
	});
	return { status, stdout, stderr };
}

/** An account with one of everything the reset must end. */
async function seedAccount(totpEnabled = true) {
	const later = new Date(Date.now() + 86_400_000);
	const user = await prisma.user.create({
		data: {
			email: `two-factor-reset-${randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'kept',
			...(totpEnabled && {
				totpEnabled,
				totpSecretEncrypted: 'secret',
				totpEnabledAt: new Date(),
				totpLastUsedStep: 7
			}),
			recoveryCodes: { create: { codeHash: randomUUID() } },
			alertPush: {
				create: {
					addressEncrypted: 'an address',
					topicSeed: 'seed',
					details: false,
					locale: 'en',
					primed: true,
					failures: 0,
					updatedAt: new Date()
				}
			},
			sessions: { create: { tokenHash: randomUUID(), expiresAt: later } },
			pendingMfaChallenges: { create: { tokenHash: randomUUID(), expiresAt: later } },
			personalAccessTokens: {
				create: {
					name: 'smoke',
					tokenHash: randomUUID(),
					scopes: 'accounts:read',
					createdAt: new Date(),
					expiresAt: later
				}
			}
		},
		select: { id: true, email: true }
	});
	created.push(user.id);
	return user;
}

async function stateOf(userId: string) {
	const user = await prisma.user.findUniqueOrThrow({
		where: { id: userId },
		select: {
			passwordHash: true,
			forcePasswordChange: true,
			totpEnabled: true,
			totpSecretEncrypted: true,
			totpEnabledAt: true,
			totpLastUsedStep: true
		}
	});
	const where = { userId };
	return {
		password: [user.passwordHash, user.forcePasswordChange],
		factor: [user.totpEnabled, user.totpSecretEncrypted, user.totpLastUsedStep],
		dated: user.totpEnabledAt !== null,
		recoveryCodes: await prisma.recoveryCode.count({ where }),
		alertAddresses: await prisma.alertPush.count({
			where: { ...where, addressEncrypted: { not: null } }
		}),
		sessions: await prisma.session.count({ where }),
		challenges: await prisma.pendingMfaChallenge.count({ where }),
		tokens: await prisma.personalAccessToken.count({ where: { ...where, revokedAt: null } }),
		events: (await prisma.securityEvent.findMany({ where, select: { kind: true } })).map(
			({ kind }) => kind
		)
	};
}

const ACCESS = {
	recoveryCodes: 1,
	alertAddresses: 1,
	sessions: 1,
	challenges: 1,
	tokens: 1,
	events: []
};
const WITH_FACTOR = {
	password: ['kept', false],
	factor: [true, 'secret', 7],
	dated: true,
	...ACCESS
};
const RESET = {
	password: ['kept', false],
	factor: [false, null, null],
	dated: false,
	recoveryCodes: 0,
	sessions: 0,
	challenges: 0,
	tokens: 0,
	alertAddresses: 0,
	events: expect.toSatisfy(
		(kinds: string[]) =>
			[...kinds].sort().join() === 'alert_address_erased,two_factor_reset_on_server'
	)
};

describe('reset-two-factor', () => {
	it('turns it off for one account, ends its access, keeps its password and leaves the others alone', async () => {
		const [target, other] = [await seedAccount(), await seedAccount()];

		const out = run(`  ${target.email.toUpperCase()} \n`);

		expect(out).toEqual({
			status: 0,
			stdout: '',
			stderr: expect.stringContaining(`Two-factor authentication is off for ${target.email}.`)
		});
		expect(await stateOf(target.id)).toEqual(RESET);
		expect(await stateOf(other.id)).toEqual(WITH_FACTOR);
	});

	it('run again, changes nothing and ends nothing', async () => {
		const target = await seedAccount(false);
		const out = run(`${target.email}\n`);
		expect(out).toEqual({
			status: 0,
			stdout: '',
			stderr: expect.stringContaining('already off')
		});
		expect(await stateOf(target.id)).toEqual({
			...WITH_FACTOR,
			factor: [false, null, null],
			dated: false
		});
	});

	it.each([
		['an address nobody has', `nobody-${randomUUID()}@budgetpilot.invalid\n`, 1, /^No account has/],
		['the placeholder of a new instance', `${BACKFILL_USER_EMAIL}\n`, 1, /^No account has/],
		['no address', '\n', 2, /^No email was given, so nothing/]
	])('refuses %s', (_, input, status, reason) => {
		expect(run(input)).toEqual({ status, stdout: '', stderr: expect.stringMatching(reason) });
	});

	it('refuses an address on the command line', async () => {
		const target = await seedAccount();
		expect(run('', [target.email]).status).toBe(2);
		expect(await stateOf(target.id)).toEqual(WITH_FACTOR);
	});

	it('leaves one line in the server log, however often it looks', async () => {
		env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
		const target = await seedAccount();
		await logServerResets();
		written.events.length = 0;
		run(`${target.email}\n`);
		const { occurredAt } = await prisma.securityEvent.findFirstOrThrow({
			where: { userId: target.id }
		});

		await logServerResets();
		await logServerResets();

		expect(written.events).toEqual([
			{
				event: 'budgetpilot.authn.two_factor_reset_on_server',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym(target.id),
					'budgetpilot.authn.two_factor_reset_at': occurredAt.toISOString()
				}
			}
		]);
	});
});
