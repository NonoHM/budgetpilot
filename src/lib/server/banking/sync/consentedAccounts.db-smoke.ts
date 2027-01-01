import { beforeAll, describe, expect, it } from 'vitest';
import { env as privateEnv } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import { MockBankConnector } from '$lib/server/banking/connectors/mock';
import type {
	ConnectionContext,
	FetchedAccountBalance,
	FetchTransactionsRange
} from '$lib/server/banking/connectors/types';
import type { ImportedTransaction } from '$lib/server/import/types';
import { completeBankAuthorization, startBankAuthorization, syncBankConnection } from './service';

/**
 * #1438: A BANK SYNC READS ONLY THE ACCOUNTS OF ITS OWN CONSENT.
 *
 * `Account.providerAccountId` is a reference a member can write, through the backup file they
 * restore. The provider's account endpoints are signed for the whole instance, not for one member,
 * so nothing there is known to refuse another member's account. The bank below is that worst case:
 * it serves any account it holds to any live session.
 *
 * Driven through the production steps (consent, export, restore, renewal, sync). The one step that
 * is the test's own is the edit of the file, which is the attacker's.
 *
 * What reddens it: without the check, the first case fetches and stores the other member's rows
 * (« synced » vs. « error »). A check that refuses too much reddens the second.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

const ORIGIN = 'http://localhost:4183';
const SYNC_ENV = {
	BANK_SYNC_ENABLED: 'true',
	BANK_SYNC_REDIRECT_ALLOWED_ORIGINS: ORIGIN
} as unknown as NodeJS.ProcessEnv;
const NOW = new Date('2026-07-19T08:00:00.000Z');
const OTHER_MEMBERS_ACCOUNT = 'other-members-account';

class OpenBankConnector extends MockBankConnector {
	/** Every account whose rows or balance were asked for. */
	readonly read: string[] = [];

	private held(accountId: string): string {
		this.read.push(accountId);
		return accountId === OTHER_MEMBERS_ACCOUNT ? 'mock-savings' : accountId;
	}

	override fetchTransactions(
		connection: ConnectionContext,
		accountId: string,
		range: FetchTransactionsRange
	): Promise<ImportedTransaction[]> {
		return super.fetchTransactions(connection, this.held(accountId), range);
	}

	override fetchAccountBalance(
		connection: ConnectionContext,
		accountId: string,
		currency: string
	): Promise<FetchedAccountBalance | null> {
		return super.fetchAccountBalance(connection, this.held(accountId), currency);
	}
}

beforeAll(() => {
	// Fixtures, not secrets: the mock encrypts its credentials, and the log hashes the member's id.
	privateEnv.TOTP_ENCRYPTION_KEY ??=
		'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
	privateEnv.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);
});

async function makeUser(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `consent-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	return id;
}

async function authorize(userId: string, connector: OpenBankConnector, renewConnectionId?: string) {
	const options = { env: SYNC_ENV, getConnector: () => connector };
	const { authorizationUrl } = await startBankAuthorization(
		{
			userId,
			provider: 'mock',
			aspspName: 'Banque Fictive Démo',
			aspspCountry: 'FR',
			origin: ORIGIN,
			renewConnectionId
		},
		options
	);
	const state = new URL(authorizationUrl).searchParams.get('state')!;
	return completeBankAuthorization({ userId, params: { state, code: 'db-smoke-code' } }, options);
}

const sync = (userId: string, connectionId: string, connector: OpenBankConnector) =>
	syncBankConnection(
		{ userId, connectionId, force: true },
		{ env: SYNC_ENV, now: () => NOW, getConnector: () => connector }
	);

type BackupFile = { accounts: { providerAccountId?: string | null }[] };

/** Connects a bank, restores the member's own backup after `edit`, and renews the consent. */
async function restoreThenRenew(
	userId: string,
	connector: OpenBankConnector,
	edit: (file: BackupFile) => void = () => {}
): Promise<string> {
	await authorize(userId, connector);
	const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
	edit(file);
	await restoreBackup(userId, parseBackupExport(file).data!);
	const restored = await prisma.bankConnection.findFirstOrThrow({ where: { userId } });
	expect([restored.status, restored.providerSessionId]).toEqual(['expired', null]);
	const renewed = await authorize(userId, connector, restored.id);
	expect(renewed.connectionId).toBe(restored.id);
	return restored.id;
}

const ledger = async (userId: string) =>
	(
		await prisma.transaction.findMany({
			where: { userId },
			select: { date: true, label: true, amountCents: true }
		})
	)
		.map((row) => `${row.date.toISOString()}|${row.label}|${row.amountCents}`)
		.sort();

describe('#1438: a bank sync reads only the accounts of its own consent', () => {
	it("reads and stores nothing when a restored file names another member's account", async () => {
		const userId = await makeUser();
		const connector = new OpenBankConnector();
		const connectionId = await restoreThenRenew(userId, connector, (file) => {
			const savings = file.accounts.find((row) => row.providerAccountId === 'mock-savings')!;
			savings.providerAccountId = OTHER_MEMBERS_ACCOUNT;
		});

		// Calibration: the restore kept the reference on the connection, and this bank serves it.
		const connection = await prisma.bankConnection.findFirstOrThrow({
			where: { id: connectionId, userId },
			include: { accounts: { select: { providerAccountId: true } } }
		});
		expect(connection.accounts.map((row) => row.providerAccountId)).toContain(
			OTHER_MEMBERS_ACCOUNT
		);
		const served = await connector.fetchTransactions(connection, OTHER_MEMBERS_ACCOUNT, {
			from: '2026-07-01',
			to: '2026-07-19'
		});
		expect(served).toHaveLength(1);
		connector.read.length = 0;

		expect(await sync(userId, connectionId, connector)).toEqual({ outcome: 'error' });
		expect(connector.read).toEqual([]);
		expect(await ledger(userId)).toEqual([]);
		expect(
			await prisma.bankConnection.findFirstOrThrow({
				where: { id: connectionId, userId },
				select: { status: true, lastSyncError: true, lastCompleteSyncAt: true }
			})
		).toEqual({
			status: 'active',
			lastSyncError: 'account_outside_consent',
			lastCompleteSyncAt: null
		});
	});

	it('syncs a restored connection once it is renewed, like one that was never restored', async () => {
		const restoredUser = await makeUser();
		const controlUser = await makeUser();
		const connector = new OpenBankConnector();
		const restored = await restoreThenRenew(restoredUser, connector);
		const control = await authorize(controlUser, connector);

		expect((await sync(restoredUser, restored, connector)).outcome).toBe('synced');
		expect((await sync(controlUser, control.connectionId, connector)).outcome).toBe('synced');

		const expected = await ledger(controlUser);
		expect(expected.length).toBeGreaterThan(0);
		expect(await ledger(restoredUser)).toEqual(expected);
		expect(await prisma.account.count({ where: { userId: restoredUser } })).toBe(2);
	});

	it('leaves a consent renewed during the sync active, when the session it replaced covers nothing', async () => {
		const userId = await makeUser();
		const connector = new OpenBankConnector();
		const { connectionId } = await authorize(userId, connector);
		const status = async () =>
			(await prisma.bankConnection.findFirstOrThrow({ where: { id: connectionId, userId } }))
				.status;
		const list = connector.listAccounts.bind(connector);

		connector.listAccounts = async () => {
			connector.listAccounts = list;
			await authorize(userId, connector, connectionId);
			return [];
		};
		expect(await sync(userId, connectionId, connector)).toEqual({ outcome: 'error' });
		expect(await status()).toBe('active');

		// Calibration: the same answer with no renewal behind it asks for one.
		connector.listAccounts = async () => [];
		expect(await sync(userId, connectionId, connector)).toEqual({ outcome: 'error' });
		expect(await status()).toBe('error');
	});
});
