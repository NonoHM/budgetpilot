import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { env } from '$env/dynamic/private';
import { BACKFILL_USER_EMAIL, hashPassword, verifyPassword } from '$lib/server/auth';
import { SETTINGS } from '$lib/server/env/settings';
import { logUserPseudonym } from '$lib/server/logging/pseudonym';
import { logServerResets } from './serverResets';
import { setTemporaryPassword } from './temporaryPassword';

/**
 * #1792 against a real engine: `scripts/reset-password.mjs`, the operator's way back in for an
 * account nobody can reset from the app. The command is a child `node` with no alias resolution, as
 * in the image, on the database this suite writes. Every assertion reads the rows, never the
 * command's own word, and a second account shows what must not move.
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

const SCRIPT = resolve(import.meta.dirname, '../../../../scripts/reset-password.mjs');
const OLD_PASSWORD = 'password-reset-smoke-old';
const created: string[] = [];

afterEach(() => {
	written.events.length = 0;
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

const childEnv = (extra: NodeJS.ProcessEnv = {}) => ({
	PATH: process.env.PATH,
	DATABASE_PROVIDER: process.env.DATABASE_PROVIDER,
	DATABASE_URL: process.env.DATABASE_URL,
	...extra
});

function run(input: string, args: string[] = [], extra: NodeJS.ProcessEnv = {}) {
	const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
		input,
		env: childEnv(extra),
		encoding: 'utf8',
		timeout: 60_000
	});
	return { status, stdout, stderr };
}

/** The command at a terminal, which `script` provides; a pipe is not one. */
function runAtTerminal(input: string) {
	const { status, stdout } = spawnSync(
		'script',
		['-qec', `"${process.execPath}" "${SCRIPT}"`, '/dev/null'],
		{ input, env: childEnv(), encoding: 'utf8', timeout: 60_000 }
	);
	return { status, screen: stdout };
}

/** The command at a terminal, and one key pressed once it asks: earlier, the key would kill it. */
async function pressAtPrompt(keys: string) {
	const child = spawn('script', ['-qec', `"${process.execPath}" "${SCRIPT}"`, '/dev/null'], {
		env: childEnv(),
		timeout: 60_000
	});
	let screen = '';
	let pressed = false;
	child.stdout.on('data', (chunk) => {
		screen += chunk;
		if (pressed || !screen.includes('Email of the account')) return;
		pressed = true;
		child.stdin.write(keys);
	});
	const status = await new Promise((done) => child.on('close', done));
	return { status, screen, pressed };
}

/** An account with one of everything a reset must end. */
async function seedAccount(options: { role?: 'ADMIN'; totpEnabled?: boolean } = {}) {
	const later = new Date(Date.now() + 86_400_000);
	const user = await prisma.user.create({
		data: {
			email: `password-reset-${randomUUID()}@budgetpilot.invalid`,
			passwordHash: await hashPassword(OLD_PASSWORD),
			alertMail: { create: { address: 'elsewhere@example.test', failures: 0, codeTries: 0 } },
			...options,
			...(options.totpEnabled && { totpSecretEncrypted: 'kept-as-it-is' }),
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
	const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
	const [sessions, challenges, tokens, alertAddresses, events] = await Promise.all([
		prisma.session.count({ where: { userId } }),
		prisma.pendingMfaChallenge.count({ where: { userId } }),
		prisma.personalAccessToken.count({ where: { userId, revokedAt: null } }),
		prisma.alertMail.count({ where: { userId } }),
		prisma.securityEvent.findMany({
			where: { userId },
			select: { kind: true, browser: true, os: true, network: true, originVaries: true },
			orderBy: { kind: 'asc' }
		})
	]);
	return {
		oldPasswordWorks: await verifyPassword(OLD_PASSWORD, user.passwordHash),
		forced: user.forcePasswordChange,
		totp: [user.totpEnabled, user.totpSecretEncrypted],
		sessions,
		challenges,
		tokens,
		alertAddresses,
		events
	};
}

const UNTOUCHED = {
	oldPasswordWorks: true,
	forced: false,
	totp: [false, null],
	sessions: 1,
	challenges: 1,
	tokens: 1,
	alertAddresses: 1,
	events: []
};
const RESET_EVENT = {
	kind: 'password_reset_on_server',
	browser: null,
	os: null,
	network: null,
	originVaries: null
};

describe('reset-password', () => {
	it('gives one account a temporary password, ends its access and leaves the others alone', async () => {
		const target = await seedAccount({ role: 'ADMIN' });
		const other = await seedAccount();

		const out = run(`  ${target.email.toUpperCase()} \n`);

		expect(out.status).toBe(0);
		// The password alone on stdout, so it can be piped; what explains it is on stderr.
		expect(out.stdout).toMatch(/^[A-Za-z0-9_-]{22}\n$/);
		expect(out.stderr).toContain(target.email);
		expect(out.stderr).not.toContain(out.stdout.trim());
		expect(out.stderr).not.toContain('two-factor');
		const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
		expect(await verifyPassword(out.stdout.trim(), passwordHash)).toBe(true);
		expect(await stateOf(target.id)).toEqual({
			oldPasswordWorks: false,
			forced: true,
			totp: [false, null],
			sessions: 0,
			challenges: 0,
			tokens: 0,
			alertAddresses: 0,
			events: [{ ...RESET_EVENT, kind: 'alert_address_erased' }, RESET_EVENT]
		});
		expect(await stateOf(other.id)).toEqual(UNTOUCHED);
	});

	it('says that a suspended account stays closed (#2032)', async () => {
		const [member, other] = [await seedAccount(), await seedAccount()];
		await prisma.user.update({ where: { id: member.id }, data: { suspendedAt: new Date() } });
		const out = run(`${member.email}\n`);
		expect(out.status).toBe(0);
		expect(out.stderr).toContain('This account is suspended');
		expect(run(`${other.email}\n`).stderr).not.toContain('suspended');
	});

	it('run twice, leaves the second password in force', async () => {
		const target = await seedAccount();
		const first = run(`${target.email}\n`).stdout.trim();
		const second = run(`${target.email}\n`).stdout.trim();
		const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
		expect([
			await verifyPassword(first, passwordHash),
			await verifyPassword(second, passwordHash)
		]).toEqual([false, true]);
	});

	it('keeps two-factor on, and says that the code is still asked', async () => {
		const target = await seedAccount({ totpEnabled: true });
		const out = run(`${target.email}\n`);
		expect(out.stderr).toContain('two-factor');
		expect((await stateOf(target.id)).totp).toEqual([true, 'kept-as-it-is']);
	});

	it('hashes at the configured cost, and at the default one when none is set', async () => {
		const costs = [];
		for (const extra of [{}, { PASSWORD_HASH_COST: '13' }]) {
			const target = await seedAccount();
			expect(run(`${target.email}\n`, [], extra).status).toBe(0);
			const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
			costs.push(Number(passwordHash.split('$')[2]));
		}
		expect(costs).toEqual([SETTINGS.PASSWORD_HASH_COST.default, 13]);
	});
});

describe('reset-password refusals change nothing', () => {
	it.each([
		['an address nobody has', `nobody-${randomUUID()}@budgetpilot.invalid\n`, 1, /^No account has/],
		['an empty line, with nobody to propose it to', '\n', 2, /^No email was given, so nothing/],
		['text that is not an address', 'paul\n', 2, /^That is not an email address/]
	])('%s', async (_, input, status, reason) => {
		const bystander = await seedAccount({ role: 'ADMIN' });
		const out = run(input);
		expect(out).toEqual({ status, stdout: '', stderr: expect.stringMatching(reason) });
		expect(await stateOf(bystander.id)).toEqual(UNTOUCHED);
	});

	// MariaDB's collation reads « é » as « e »: the address found is not the one typed.
	it('an address that only looks like one', async () => {
		const target = await seedAccount();
		const email = target.email.replace('password', 'pässword');
		await prisma.user.update({ where: { id: target.id }, data: { email } });
		expect(run(`${target.email}\n`).status).toBe(1);
		expect(await stateOf(target.id)).toEqual(UNTOUCHED);
	});

	// `ps` and the shell's history keep a command line, so an address there is refused, not read.
	it('an address on the command line', async () => {
		const target = await seedAccount();
		const out = run(`${target.email}\n`, [target.email]);
		expect(out.status).toBe(2);
		expect(out.stdout).toBe('');
		expect(await stateOf(target.id)).toEqual(UNTOUCHED);
	});

	// The server refuses to start without one; `./dev.db` here could be another database.
	it('no database address', async () => {
		const target = await seedAccount();
		const out = run(`${target.email}\n`, [], { DATABASE_URL: undefined });
		expect(out).toEqual({
			status: 2,
			stdout: '',
			stderr: expect.stringMatching(/^DATABASE_URL is not set/)
		});
	});

	it('a database it cannot read is a failure, never « no account »', () => {
		const provider = process.env.DATABASE_PROVIDER ?? 'sqlite';
		const DATABASE_URL =
			provider === 'sqlite'
				? 'file:/nonexistent-1792/directory/smoke.db'
				: `${provider === 'mysql' ? 'mysql' : 'postgresql'}://nobody:nothing@127.0.0.1:1/none`;
		const out = run('someone@budgetpilot.invalid\n', [], { DATABASE_URL });
		expect(out.status).toBe(2);
		expect(out.stdout).toBe('');
		expect(out.stderr).toMatch(/^The reset did not finish/);
	}, 60_000);
});

/** The administrator a SQLite database is migrated with; the other engines have none until here. */
async function seedPlaceholder() {
	const row = { email: BACKFILL_USER_EMAIL, passwordHash: 'BACKFILL_LOGIN_DISABLED' };
	if (await prisma.user.findUnique({ where: { email: row.email } })) return;
	created.push((await prisma.user.create({ data: { ...row, role: 'ADMIN' } })).id);
}

describe('reset-password on an instance nobody registered on', () => {
	// The first registration claims the placeholder by its hash: a reset would lock everyone out.
	it('refuses the placeholder, typed or proposed', async () => {
		await prisma.user.deleteMany({ where: { id: { in: created } } });
		await seedPlaceholder();
		expect(run(`${BACKFILL_USER_EMAIL}\n`)).toEqual({
			status: 1,
			stdout: '',
			stderr: 'No account has this email.\n'
		});
		const enter = runAtTerminal('\n');
		expect(enter.status).toBe(2);
		expect(enter.screen).not.toContain('@');
		const { passwordHash } = await prisma.user.findUniqueOrThrow({
			where: { email: BACKFILL_USER_EMAIL }
		});
		expect(passwordHash).toBe('BACKFILL_LOGIN_DISABLED');
	});
});

describe('the server log', () => {
	it('gets one line per reset, with when it was made, however many processes look', async () => {
		env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);
		const target = await seedAccount();
		await logServerResets();
		written.events.length = 0;

		run(`${target.email}\n`);
		const { occurredAt } = await prisma.securityEvent.findFirstOrThrow({
			where: { userId: target.id }
		});
		// The second may lose the row to the first and be refused by the engine; its next minute retries.
		await Promise.allSettled([logServerResets(), logServerResets()]);
		await logServerResets();

		expect(written.events).toEqual([
			{
				event: 'budgetpilot.authn.password_reset_on_server',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym(target.id),
					'budgetpilot.authn.password_reset_at': occurredAt.toISOString()
				}
			}
		]);
	});

	it('gets nothing for a reset an administrator makes, which has its own line', async () => {
		const target = await seedAccount();
		await prisma.$transaction((tx) =>
			setTemporaryPassword(
				tx,
				target.id,
				{ passwordHash: 'not-a-hash', expiresAt: new Date() },
				'password_reset_by_admin'
			)
		);
		await logServerResets();
		expect(written.events).toEqual([]);
		// Its row counts as any other: 0 is only for a line still to write.
		expect(
			await prisma.securityEvent.findMany({
				where: { userId: target.id, kind: 'password_reset_by_admin' },
				select: { count: true }
			})
		).toEqual([{ count: 1 }]);
	});
});

describe('reset-password at a terminal', () => {
	it('proposes the only administrator, and Enter takes them', async () => {
		await prisma.user.deleteMany({ where: { id: { in: created } } });
		await seedPlaceholder();
		expect(
			await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { email: true } })
		).toEqual([{ email: BACKFILL_USER_EMAIL }]);
		const boss = await seedAccount({ role: 'ADMIN' });
		await seedAccount();
		// Piped, nobody saw the proposal, so an empty line accepts nothing.
		expect(run('\n').status).toBe(2);
		expect(await stateOf(boss.id)).toEqual(UNTOUCHED);
		const out = runAtTerminal('\n');
		expect(out.screen).toContain(`[${boss.email}]`);
		expect(out.status).toBe(0);
		expect((await stateOf(boss.id)).forced).toBe(true);
	});

	it.each([
		['Ctrl+C', '\x03'],
		['Ctrl+D', '\x04'],
		['Ctrl+C after part of another address', 'someone\x03']
	])('%s changes nothing', async (_, keys) => {
		await prisma.user.deleteMany({ where: { id: { in: created } } });
		const boss = await seedAccount({ role: 'ADMIN' });
		const out = await pressAtPrompt(keys);
		expect(out.screen).toContain(`[${boss.email}]`);
		expect([out.pressed, out.status]).toEqual([true, 2]);
		expect(await stateOf(boss.id)).toEqual(UNTOUCHED);
	});

	it('proposes the one administrator who is not suspended (#2032)', async () => {
		await prisma.user.deleteMany({ where: { id: { in: created } } });
		const boss = await seedAccount({ role: 'ADMIN' });
		const other = await seedAccount({ role: 'ADMIN' });
		await prisma.user.update({ where: { id: other.id }, data: { suspendedAt: new Date() } });
		expect(runAtTerminal('\n').screen).toContain(`[${boss.email}]`);
		expect(await stateOf(other.id)).toEqual(UNTOUCHED);
	});

	it('proposes nobody when there are two', async () => {
		await seedAccount({ role: 'ADMIN' });
		const other = await seedAccount({ role: 'ADMIN' });
		const out = runAtTerminal('\n');
		expect(out.screen).not.toContain('@');
		expect(out.status).toBe(2);
		expect(await stateOf(other.id)).toEqual(UNTOUCHED);
	});
});
