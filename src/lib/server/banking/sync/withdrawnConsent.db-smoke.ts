import { generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { isRedirect, type Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import * as m from '$lib/paraglide/messages';
import { createSession, hashPassword, readSessionUser, SESSION_COOKIE } from '$lib/server/auth';
import { buildBackupExport } from '$lib/server/backup/export';
import { prisma } from '$lib/server/db';
import { EVENT } from '$lib/server/logging/names';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions as adminActions } from '../../../../routes/admin/+page.server';
import { actions as connectionActions } from '../../../../routes/imports/bank-connections/+page.server';
import { actions as settingsActions } from '../../../../routes/settings/+page.server';

/**
 * #832: WHAT ENDS A BANK CONNECTION HERE ENDS THE CONSENT AT THE PROVIDER TOO.
 *
 * Four production actions drop a connection: forgetting it, deleting one's account, an administrator
 * deleting a member, and a restore. Each is driven through its route, and the figure is the number
 * of `DELETE /sessions/{id}` the provider received. It was 0 on all four before the fix.
 *
 * The provider is a stand-in for `fetch`, so the client, its allowlist and its signature are real.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

const written = vi.hoisted(() => ({ events: [] as { event: string; attributes: object }[] }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: { event: string; attributes: object }) => void written.events.push(event)
}));

const PASSWORD = 'withdrawn-consent-password';
const DAY_MS = 24 * 60 * 60 * 1000;
let passwordHash: string;

/** What the provider received, as « METHOD /path », and what it answers. */
const received: string[] = [];
let answer: () => Response | Promise<Response>;
/** Whether the connection's row was still there when the provider was asked. */
let rowsWhenAsked: number[] = [];

const accepted = () => Response.json({ message: 'OK' });
const refused = (status: number, error: string) => () =>
	Response.json({ code: status, message: 'not for a screen or a log', error }, { status });

beforeAll(async () => {
	const { privateKey } = generateKeyPairSync('rsa', {
		modulusLength: 2048,
		privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
		publicKeyEncoding: { type: 'spki', format: 'pem' }
	});
	Object.assign(env, {
		RATE_LIMIT_HASH_SECRET: 'c7'.repeat(32),
		TOTP_ENCRYPTION_KEY: 'd8'.repeat(32),
		ORIGIN: 'http://localhost',
		BANK_SYNC_ENABLED: 'true',
		ENABLE_BANKING_APP_ID: 'db-smoke-app',
		ENABLE_BANKING_PRIVATE_KEY: privateKey
	});
	passwordHash = await hashPassword(PASSWORD);
});

beforeEach(() => {
	received.length = 0;
	rowsWhenAsked = [];
	written.events.length = 0;
	answer = accepted;
	env.BANK_SYNC_ENABLED = 'true';
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		const { pathname } = new URL(url);
		received.push(`${init.method} ${pathname}`);
		rowsWhenAsked.push(
			await prisma.bankConnection.count({
				where: { providerSessionId: pathname.split('/').at(-1) }
			})
		);
		return answer();
	});
});

afterEach(async () => {
	vi.unstubAllGlobals();
	await prisma.user.deleteMany({ where: { email: { startsWith: 'withdrawn-' } } });
});

async function person(role: 'ADMIN' | 'USER' = 'USER') {
	const { id } = await prisma.user.create({
		data: {
			email: `withdrawn-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash,
			role
		},
		select: { id: true }
	});
	let token = '';
	const cookies = { get: () => undefined, set: (_: string, value: string) => (token = value) };
	await createSession(id, cookies as unknown as Cookies, null);
	return { id, token };
}
type Person = Awaited<ReturnType<typeof person>>;

async function connect(
	userId: string,
	aspspName: string,
	over: { providerSessionId?: string | null; consentExpiresAt?: Date | null } = {}
) {
	return prisma.bankConnection.create({
		data: {
			userId,
			provider: 'enablebanking',
			providerSessionId: crypto.randomUUID(),
			consentExpiresAt: new Date(Date.now() + 90 * DAY_MS),
			aspspName,
			aspspCountry: 'FR',
			...over
		}
	});
}

async function act(
	actions: object,
	action: string,
	{ token }: Person,
	fields: Record<string, string | File>
): Promise<unknown> {
	const body = new FormData();
	body.set(REAUTH_FIELDS.password, PASSWORD);
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	const event = requestEvent({
		cookies: {
			get: (name: string) => (name === SESSION_COOKIE ? token : undefined),
			set: () => {},
			delete: () => {}
		} as unknown as Cookies,
		getClientAddress: () => `10.${[...crypto.getRandomValues(new Uint8Array(3))].join('.')}`,
		request: new Request('http://localhost/', { method: 'POST', body }),
		locals: { user: await readSessionUser(token) }
	});
	try {
		return await (actions as Record<string, (e: unknown) => unknown>)[action](event);
	} catch (thrown) {
		if (isRedirect(thrown)) return { redirect: thrown.location };
		throw thrown;
	}
}

const forget = (who: Person, connectionId: string) =>
	act(connectionActions, 'delete', who, { connectionId });
const leave = (who: Person) =>
	act(settingsActions, 'deleteAccount', who, {
		confirmation: m.settings_delete_confirmation_phrase()
	});
const deleteMember = (admin: Person, targetUserId: string) =>
	act(adminActions, 'deleteUser', admin, { targetUserId });
const restore = (who: Person, file: unknown) =>
	act(settingsActions, 'restoreData', who, {
		backupFile: new File([JSON.stringify(file)], 'backup.json', { type: 'application/json' })
	});

const withdrawalOf = ({ providerSessionId }: { providerSessionId: string | null }) =>
	`DELETE /sessions/${providerSessionId}`;
const failures = () =>
	written.events.filter(({ event }) => event === EVENT.bankConsentWithdrawalFailed);

describe('the consent is withdrawn', () => {
	it('when a connection is forgotten, before its row goes, so a cut leaves it to try again', async () => {
		const who = await person();
		const connection = await connect(who.id, 'Banque A');
		const other = await connect(who.id, 'Banque B');

		const result = await forget(who, connection.id);

		expect.soft(received).toEqual([withdrawalOf(connection)]);
		expect.soft(rowsWhenAsked).toEqual([1]);
		expect.soft(result).toEqual({ success: m.bank_connections_deleted_success() });
		const left = await prisma.bankConnection.findMany({ where: { userId: who.id } });
		expect.soft(left.map(({ id }) => id)).toEqual([other.id]);
		expect.soft(failures()).toEqual([]);
	});

	it('for each connection of a deleted account, and of no other member', async () => {
		await person('ADMIN');
		const who = await person();
		// The second with no known end: it may still be live.
		const mine = [
			await connect(who.id, 'Banque A'),
			await connect(who.id, 'Banque B', { consentExpiresAt: null })
		];
		await connect((await person()).id, 'Banque A');

		expect.soft(await leave(who)).toEqual({ redirect: '/login' });

		expect.soft(received.toSorted()).toEqual(mine.map(withdrawalOf).toSorted());
		// After the commit: a deletion can still be refused inside it.
		expect.soft(rowsWhenAsked).toEqual([0, 0]);
	});

	it('when an administrator deletes the member', async () => {
		const admin = await person('ADMIN');
		const own = await connect(admin.id, 'Banque A');
		const member = await person();
		const connection = await connect(member.id, 'Banque A');

		const result = await deleteMember(admin, member.id);

		expect.soft(received).toEqual([withdrawalOf(connection)]);
		expect.soft(rowsWhenAsked).toEqual([0]);
		expect.soft(result).toEqual({ deleteSuccess: m.admin_delete_success() });
		expect.soft(await prisma.bankConnection.count({ where: { id: own.id } })).toBe(1);
	});

	it('when a restore replaces the connections', async () => {
		const who = await person();
		const connection = await connect(who.id, 'Banque A');
		const file = JSON.parse(JSON.stringify(await buildBackupExport(who.id)));

		const result = await restore(who, file);

		expect.soft(received).toEqual([withdrawalOf(connection)]);
		expect.soft(rowsWhenAsked).toEqual([0]);
		expect.soft(result).toEqual({ restoreSuccess: m.settings_success_restored() });
	});
});

describe('the consent is left alone', () => {
	it('when the last administrator is refused the deletion of their account', async () => {
		// « Last » is about every account there is: the migration's own administrator, given back after.
		const others = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
		const named = { id: { in: others.map(({ id }) => id) } };
		await prisma.user.updateMany({ where: named, data: { role: 'USER' } });
		onTestFinished(async () => {
			await prisma.user.updateMany({ where: named, data: { role: 'ADMIN' } });
		});
		const admin = await person('ADMIN');
		await person();
		await connect(admin.id, 'Banque A');

		expect
			.soft(await leave(admin))
			.toMatchObject({ status: 400, data: { deleteError: m.settings_error_last_admin() } });

		expect.soft(received).toEqual([]);
		expect.soft(await prisma.bankConnection.count({ where: { userId: admin.id } })).toBe(1);
	});

	it('when the connection named is another member’s', async () => {
		const who = await person();
		const theirs = await connect((await person()).id, 'Banque A');

		expect.soft(await forget(who, theirs.id)).toMatchObject({ status: 404 });

		expect.soft(received).toEqual([]);
		expect.soft(await prisma.bankConnection.count({ where: { id: theirs.id } })).toBe(1);
	});

	it('when there is none to withdraw: a restored connection, or one past its end', async () => {
		const who = await person();
		const restored = await connect(who.id, 'Banque A', { providerSessionId: null });
		const ended = await connect(who.id, 'Banque B', {
			consentExpiresAt: new Date(Date.now() - DAY_MS)
		});

		for (const { id } of [restored, ended]) {
			expect.soft(await forget(who, id)).toEqual({ success: m.bank_connections_deleted_success() });
		}

		expect.soft(received).toEqual([]);
	});
});

describe('a withdrawal the provider does not confirm', () => {
	const warning = (...banks: string[]) => ({
		lines: banks.map((bank) => m.bank_consent_kept({ bank })),
		help: m.bank_consent_kept_help()
	});

	it('is said, with the bank, and the connection goes all the same', async () => {
		const who = await person();
		const connection = await connect(who.id, 'Banque A');
		answer = refused(503, 'ASPSP_TIMEOUT');

		const result = await forget(who, connection.id);

		expect.soft(result).toEqual({
			success: m.bank_connections_deleted_success(),
			warnings: [warning('Banque A')]
		});
		expect.soft(await prisma.bankConnection.count({ where: { userId: who.id } })).toBe(0);
		expect.soft(failures()).toEqual([
			{
				event: EVENT.bankConsentWithdrawalFailed,
				attributes: {
					'budgetpilot.bank.connection_id': connection.id,
					'error.type': 'http_error',
					'http.response.status_code': 503,
					'budgetpilot.bank.provider_code': 'ASPSP_TIMEOUT'
				}
			}
		]);
	});

	it('is said to both of two requests sent at once', async () => {
		const who = await person();
		const connection = await connect(who.id, 'Banque A');
		let bothAsked = () => {};
		const both = new Promise<void>((resolve) => (bothAsked = resolve));
		answer = async () => {
			if (received.length === 2) bothAsked();
			await both;
			return refused(503, 'ASPSP_TIMEOUT')();
		};

		const results = await Promise.all([forget(who, connection.id), forget(who, connection.id)]);

		for (const result of results) {
			expect.soft(result).toMatchObject({ warnings: [warning('Banque A')] });
		}
		expect.soft(await prisma.bankConnection.count({ where: { userId: who.id } })).toBe(0);
	});

	it('is said after a restore', async () => {
		const who = await person();
		await connect(who.id, 'Banque A');
		const file = JSON.parse(JSON.stringify(await buildBackupExport(who.id)));
		answer = () => Promise.reject(new TypeError('fetch failed'));

		expect(await restore(who, file)).toEqual({
			restoreSuccess: m.settings_success_restored(),
			consentsKept: warning('Banque A')
		});
	});

	it('is said on the sign-in page after one’s own account is deleted', async () => {
		await person('ADMIN');
		const who = await person();
		await connect(who.id, 'Banque A');
		answer = refused(500, 'UNAUTHORIZED_ACCESS');

		expect.soft(await leave(who)).toEqual({ redirect: '/login?notice=bank_consent_kept' });
		expect.soft(await prisma.user.count({ where: { id: who.id } })).toBe(0);
	});

	it('is said to the administrator without naming the member’s bank', async () => {
		const admin = await person('ADMIN');
		const member = await person();
		await connect(member.id, 'Banque A');
		answer = refused(500, 'UNAUTHORIZED_ACCESS');

		const result = await deleteMember(admin, member.id);

		expect.soft(result).toEqual({ deleteSuccess: m.admin_delete_success(), consentKept: true });
		expect.soft(await prisma.user.count({ where: { id: member.id } })).toBe(0);
	});

	it('includes an instance where bank sync is off: nothing is called', async () => {
		const who = await person();
		const connection = await connect(who.id, 'Banque A');
		env.BANK_SYNC_ENABLED = 'false';

		const result = await forget(who, connection.id);

		expect.soft(received).toEqual([]);
		expect.soft(result).toMatchObject({ warnings: [warning('Banque A')] });
	});
});
