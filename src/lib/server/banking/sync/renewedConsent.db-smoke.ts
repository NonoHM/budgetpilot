import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { env as privateEnv } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import { MockBankConnector } from '$lib/server/banking/connectors/mock';
import { UNCLASSIFIED_CATEGORY } from '$lib/server/import/utils/safety';
import { createImportBatch, persistImportedTransactions } from '$lib/server/import/persist';
import { moveProviderKeys } from '$lib/server/import/providerKeys';
import { computeDedupeKeyHash } from '$lib/server/import/dedupeKey';
import type {
	AuthorizationCallbackInput,
	BankConnectorAccount,
	ConnectionContext,
	EstablishedConnection,
	FetchedAccountBalance,
	FetchTransactionsRange
} from '$lib/server/banking/connectors/types';
import type { ImportedTransaction } from '$lib/server/import/types';
import {
	completeBankAuthorization,
	deleteBankConnection,
	startBankAuthorization,
	syncBankConnection
} from './service';

/**
 * #1996: A RENEWED CONSENT KEEPS THE SAME ACCOUNTS.
 *
 * Enable Banking ties an account's id to one session, so the bank below hands out new ids at each
 * consent and refuses the ids of another session. What stays the same is the account's stable id.
 * The checking account's rows carry an entry reference, which puts the account's stored id in their
 * deduplication key; the savings rows carry none.
 *
 * Driven through the production steps (consent, sync, export, restore, renewal). `bank.hidesStableIds`
 * is what 1.7 saw, so the rows it leaves are the rows 1.7 stored, written by the same code.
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
const LATER = new Date('2026-09-20T08:00:00.000Z');
const CHECKING = 'mock-checking';
const SAVINGS = 'mock-savings';
const CHECKING_NAME = 'Compte courant (démo)';
const SAVINGS_NAME = 'Livret (démo)';

class RenewingBank extends MockBankConnector {
	/** The accounts the member agrees to at the next consent. */
	consents = [CHECKING, SAVINGS];
	hidesStableIds = false;
	/** A bank that gives the same ids again at the next consent. */
	keepsIds = false;
	/** What the bank calls each account for good; two accounts can share one. */
	stableIds: Record<string, string> = { [CHECKING]: 'Hash|A%b=', [SAVINGS]: 'Hash|C%d=' };
	/** What the bank says an account is, when it says it. */
	described: Record<string, Partial<BankConnectorAccount>> = {};
	/** Every account whose rows were asked for, by what the account really is. */
	readonly read: string[] = [];
	private readonly sessions = new Map<string, Map<string, string>>();

	private listed(sessionId: string, accounts: BankConnectorAccount[]): BankConnectorAccount[] {
		return [...this.sessions.get(sessionId)!].map(([id, real]) => ({
			...accounts.find((account) => account.id === real)!,
			...this.described[real],
			id,
			...(this.hidesStableIds ? {} : { stableId: this.stableIds[real] })
		}));
	}

	private real(connection: ConnectionContext, accountId: string): string {
		const real = this.sessions.get(connection.providerSessionId!)?.get(accountId);
		if (!real) throw new Error('Account of another session');
		return real;
	}

	override async completeAuthorization(
		input: AuthorizationCallbackInput
	): Promise<EstablishedConnection> {
		const established = await super.completeAuthorization(input);
		this.sessions.set(
			established.providerSessionId,
			new Map(this.consents.map((real) => [this.keepsIds ? real : crypto.randomUUID(), real]))
		);
		return {
			...established,
			accounts: this.listed(established.providerSessionId, established.accounts!)
		};
	}

	override async listAccounts(connection: ConnectionContext): Promise<BankConnectorAccount[]> {
		return this.listed(connection.providerSessionId!, await super.listAccounts(connection));
	}

	override async fetchTransactions(
		connection: ConnectionContext,
		accountId: string,
		range: FetchTransactionsRange
	): Promise<ImportedTransaction[]> {
		const real = this.real(connection, accountId);
		this.read.push(real);
		const rows = await super.fetchTransactions(connection, real, range);
		if (real !== CHECKING) return rows;
		return rows.map((row) => ({
			...row,
			metadata: { ...row.metadata, reference: `ref|${row.date}|${row.amountCents}` }
		}));
	}

	override async fetchAccountBalance(
		connection: ConnectionContext,
		accountId: string,
		currency: string
	): Promise<FetchedAccountBalance | null> {
		return super.fetchAccountBalance(connection, this.real(connection, accountId), currency);
	}
}

beforeAll(() => {
	// Fixtures, not secrets: the mock encrypts its credentials, and the log hashes the member's id.
	privateEnv.TOTP_ENCRYPTION_KEY ??=
		'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
	privateEnv.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);
});

afterEach(() => vi.restoreAllMocks());

async function makeUser(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `renewal-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	return id;
}

async function consent(userId: string, bank: RenewingBank, renewConnectionId?: string) {
	const options = { env: SYNC_ENV, getConnector: () => bank };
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
	const { connectionId } = await completeBankAuthorization(
		{ userId, params: { state, code: 'db-smoke-code' } },
		options
	);
	return connectionId;
}

const sync = (userId: string, connectionId: string, bank: RenewingBank, now = NOW) =>
	syncBankConnection(
		{ userId, connectionId, force: true },
		{ env: SYNC_ENV, now: () => now, getConnector: () => bank }
	);

async function ledger(userId: string): Promise<string[]> {
	const rows = await prisma.transaction.findMany({
		where: { userId },
		select: { date: true, label: true, amountCents: true, account: { select: { name: true } } }
	});
	return rows
		.map((row) =>
			[row.account.name, row.date.toISOString().slice(0, 10), row.label, row.amountCents].join('|')
		)
		.sort();
}

const accountNames = async (userId: string) =>
	(await prisma.account.findMany({ where: { userId }, select: { name: true } }))
		.map(({ name }) => name)
		.sort();

/** The ledger of a member whose consent never changed. */
async function neverRenewed(now = NOW): Promise<string[]> {
	const userId = await makeUser();
	const bank = new RenewingBank();
	const connectionId = await consent(userId, bank);
	await sync(userId, connectionId, bank);
	if (now !== NOW) await sync(userId, connectionId, bank, now);
	return ledger(userId);
}

/** Every stored key goes with its own fingerprint, or the row is invisible to the duplicate check. */
async function expectKeysPaired(userId: string): Promise<void> {
	const rows = await prisma.transaction.findMany({
		where: { userId },
		select: { dedupeKey: true, dedupeKeyHash: true }
	});
	expect(rows.length).toBeGreaterThan(0);
	for (const { dedupeKey, dedupeKeyHash } of rows) {
		expect(dedupeKeyHash).toBe(computeDedupeKeyHash(dedupeKey!));
	}
}

describe('#1996: a renewed consent keeps the same accounts', () => {
	it('gives one account per bank account and no doubled row', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		const connectionId = await consent(userId, bank);
		await sync(userId, connectionId, bank);
		const before = await ledger(userId);
		expect(before.length).toBeGreaterThan(0);

		expect(await consent(userId, bank, connectionId)).toBe(connectionId);
		expect(await sync(userId, connectionId, bank)).toMatchObject({
			outcome: 'synced',
			importedRows: 0
		});
		expect(await accountNames(userId)).toEqual([CHECKING_NAME, SAVINGS_NAME]);
		expect(await ledger(userId)).toEqual(before);
	});

	it('does so after a backup is restored', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		await sync(userId, await consent(userId, bank), bank);
		const before = await ledger(userId);
		const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
		await restoreBackup(userId, parseBackupExport(file).data!);
		const { id } = await prisma.bankConnection.findFirstOrThrow({ where: { userId } });

		await consent(userId, bank, id);
		expect(await sync(userId, id, bank)).toMatchObject({ outcome: 'synced', importedRows: 0 });
		expect(await accountNames(userId)).toEqual([CHECKING_NAME, SAVINGS_NAME]);
		expect(await ledger(userId)).toEqual(before);
	});

	it('does so when the connection is deleted and the bank connected again', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		const first = await consent(userId, bank);
		await sync(userId, first, bank);
		const before = await ledger(userId);
		await deleteBankConnection(userId, first);

		const second = await consent(userId, bank);
		expect(await sync(userId, second, bank)).toMatchObject({
			outcome: 'synced',
			importedRows: 0
		});
		expect(await ledger(userId)).toEqual(before);
	});

	it('moves the accounts of a dead consent to the bank connected again, never those of a live one', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		const first = await consent(userId, bank);
		await sync(userId, first, bank);
		const before = await ledger(userId);
		const linked = (bankConnectionId: string) =>
			prisma.account.count({ where: { userId, bankConnectionId } });

		const beside = await consent(userId, bank);
		expect([await linked(first), await linked(beside)]).toEqual([2, 0]);

		await prisma.bankConnection.updateMany({
			where: { id: first, userId },
			data: { status: 'expired' }
		});
		const second = await consent(userId, bank);
		expect([await linked(first), await linked(second)]).toEqual([0, 2]);
		expect(await sync(userId, second, bank)).toMatchObject({
			outcome: 'synced',
			importedRows: 0
		});
		expect(await ledger(userId)).toEqual(before);
	});

	it('refuses two buckets that are one bank account in this session', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		const connectionId = await consent(userId, bank);
		await sync(userId, connectionId, bank);
		const before = await ledger(userId);
		// The bank gives no stable id as it answers the consent, then gives it to the sync.
		bank.hidesStableIds = true;
		await consent(userId, bank, connectionId);
		bank.hidesStableIds = false;
		expect(await prisma.account.count({ where: { userId } })).toBe(4);
		bank.read.length = 0;
		expect(await sync(userId, connectionId, bank)).toEqual({ outcome: 'error' });
		expect(bank.read).toEqual([]);
		expect(await ledger(userId)).toEqual(before);
	});

	it('refuses, rather than skips, when the bank stops giving stable ids', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		const connectionId = await consent(userId, bank);
		await sync(userId, connectionId, bank);
		const before = await ledger(userId);
		bank.hidesStableIds = true;
		await consent(userId, bank, connectionId);
		bank.read.length = 0;
		expect(await sync(userId, connectionId, bank)).toEqual({ outcome: 'error' });
		expect(bank.read).toEqual([]);
		expect(await ledger(userId)).toEqual(before);
	});

	describe('accounts stored by 1.7, under the id of their session', () => {
		async function storedBy17() {
			const userId = await makeUser();
			const bank = new RenewingBank();
			bank.hidesStableIds = true;
			const connectionId = await consent(userId, bank);
			await sync(userId, connectionId, bank);
			const before = await ledger(userId);
			bank.hidesStableIds = false;
			return { userId, bank, connectionId, before };
		}

		it('are recognised by the next renewal, when a sync came first', async () => {
			const { userId, bank, connectionId, before } = await storedBy17();
			expect(await sync(userId, connectionId, bank)).toMatchObject({
				outcome: 'synced',
				importedRows: 0
			});
			await expectKeysPaired(userId);
			await consent(userId, bank, connectionId);
			expect(await sync(userId, connectionId, bank)).toMatchObject({
				outcome: 'synced',
				importedRows: 0
			});
			expect(await accountNames(userId)).toEqual([CHECKING_NAME, SAVINGS_NAME]);
			expect(await ledger(userId)).toEqual(before);
		});

		it('are recognised by a renewal with no sync before it', async () => {
			const { userId, bank, connectionId, before } = await storedBy17();
			await consent(userId, bank, connectionId);
			expect(await sync(userId, connectionId, bank)).toMatchObject({
				outcome: 'synced',
				importedRows: 0
			});
			expect(await accountNames(userId)).toEqual([CHECKING_NAME, SAVINGS_NAME]);
			expect(await ledger(userId)).toEqual(before);
			await expectKeysPaired(userId);
		});

		it('stop the sync rather than double their rows, when their session no longer answers', async () => {
			const { userId, bank, connectionId, before } = await storedBy17();
			const list = bank.listAccounts.bind(bank);
			bank.listAccounts = () => Promise.reject(new Error('session gone'));
			await consent(userId, bank, connectionId);
			bank.listAccounts = list;
			bank.read.length = 0;
			expect(await sync(userId, connectionId, bank)).toEqual({ outcome: 'error' });
			expect(bank.read).toEqual([]);
			expect(await ledger(userId)).toEqual(before);
		});

		it('go on with the last account once the bank is connected again, when 1.7 already made a second one', async () => {
			const { userId, bank, connectionId } = await storedBy17();
			bank.hidesStableIds = true;
			const list = bank.listAccounts.bind(bank);
			bank.listAccounts = () => Promise.reject(new Error('session gone'));
			await consent(userId, bank, connectionId);
			bank.listAccounts = list;
			bank.hidesStableIds = false;
			expect(await sync(userId, connectionId, bank)).toEqual({ outcome: 'error' });

			await deleteBankConnection(userId, connectionId);
			const again = await consent(userId, bank);
			expect(await prisma.account.count({ where: { userId } })).toBe(4);
			expect(await sync(userId, again, bank)).toMatchObject({ outcome: 'synced' });
		});

		it('are recognised when the new session lists the same id, though the old one no longer answers', async () => {
			const userId = await makeUser();
			const bank = new RenewingBank();
			bank.hidesStableIds = true;
			bank.keepsIds = true;
			const connectionId = await consent(userId, bank);
			await sync(userId, connectionId, bank);
			const before = await ledger(userId);
			bank.hidesStableIds = false;
			const list = bank.listAccounts.bind(bank);
			bank.listAccounts = () => Promise.reject(new Error('session gone'));
			await consent(userId, bank, connectionId);
			bank.listAccounts = list;
			expect(await sync(userId, connectionId, bank)).toMatchObject({
				outcome: 'synced',
				importedRows: 0
			});
			expect(await ledger(userId)).toEqual(before);
		});

		it('stay two accounts when two connections hold the same bank account', async () => {
			const { userId, bank, connectionId } = await storedBy17();
			bank.hidesStableIds = true;
			const beside = await consent(userId, bank);
			await sync(userId, beside, bank);
			const before = await ledger(userId);
			bank.hidesStableIds = false;
			for (const id of [connectionId, beside, connectionId, beside]) {
				expect(await sync(userId, id, bank)).toMatchObject({
					outcome: 'synced',
					importedRows: 0
				});
			}
			expect(await ledger(userId)).toEqual(before);
			const ids = await prisma.account.findMany({
				where: { userId },
				select: { providerAccountId: true }
			});
			expect(new Set(ids.map((row) => row.providerAccountId)).size).toBe(4);
		});

		it('leave a row as it was when its new key is already held', async () => {
			const { userId, bank, connectionId } = await storedBy17();
			await importStatement(userId);
			await sync(userId, connectionId, bank);
			const { id: accountId, providerAccountId } = await prisma.account.findFirstOrThrow({
				where: { userId, name: CHECKING_NAME }
			});
			// What a racing import leaves: the same statement under the id the account no longer has.
			await prisma.account.update({
				where: { id: accountId },
				data: { providerAccountId: 'old|session%id' }
			});
			expect((await importStatement(userId)).importedRows).toBe(2);
			const keys = async () =>
				(await prisma.transaction.findMany({ where: { userId }, select: { dedupeKey: true } })).map(
					(row) => row.dedupeKey
				);
			const before = (await keys()).sort();
			await prisma.$transaction((tx) =>
				moveProviderKeys(tx, userId, 'old|session%id', providerAccountId!)
			);
			expect((await keys()).sort()).toEqual(before);
		});

		/** A statement filed into the synced account: its rows key on that account's id too. */
		async function importStatement(userId: string) {
			const { id: accountId } = await prisma.account.findFirstOrThrow({
				where: { userId, name: CHECKING_NAME }
			});
			const transactions = [1, 2].map((n): ImportedTransaction => ({
				id: `statement-${n}`,
				date: '2026-03-04',
				label: 'CB STATEMENT DEMO',
				amountCents: -1_000 * n,
				exponent: 2,
				category: UNCLASSIFIED_CATEGORY,
				source: 'banque_populaire',
				metadata: { reference: `STMT${n}`, notes: '', type: 'expense' }
			}));
			const importBatchId = await createImportBatch({
				userId,
				accountId,
				source: 'banque_populaire',
				fileName: 'statement.csv',
				profile: 'banque_populaire',
				rowCount: 2,
				invalidRows: 0,
				period: { from: '2026-03-04', to: '2026-03-04' }
			});
			return persistImportedTransactions({
				userId,
				accountId,
				importBatchId,
				source: 'banque_populaire',
				transactions
			});
		}

		it('keep the rows of a statement filed into them recognised', async () => {
			const { userId, bank, connectionId } = await storedBy17();
			expect((await importStatement(userId)).importedRows).toBe(2);
			await sync(userId, connectionId, bank);
			expect((await importStatement(userId)).importedRows).toBe(0);
			await expectKeysPaired(userId);
		});

		it('keep them recognised when the account moves while the statement is being written', async () => {
			const { userId, bank, connectionId } = await storedBy17();
			const find = prisma.transaction.findFirst.bind(prisma.transaction);
			let moved = false;
			// The first read of the write loop: the keys are built, no row is stored yet.
			vi.spyOn(prisma.transaction, 'findFirst').mockImplementation(((query: never) => {
				if (moved) return find(query);
				moved = true;
				return sync(userId, connectionId, bank).then(() => find(query));
			}) as never);
			expect((await importStatement(userId)).importedRows).toBe(2);
			expect(moved).toBe(true);
			expect((await importStatement(userId)).importedRows).toBe(0);
			await expectKeysPaired(userId);
		});

		it('change nothing of another member whose accounts carry the same ids', async () => {
			const members = [await makeUser(), await makeUser()];
			const bank = new RenewingBank();
			bank.hidesStableIds = true;
			bank.keepsIds = true;
			const connections: string[] = [];
			for (const userId of members) {
				connections.push(await consent(userId, bank));
				await sync(userId, connections.at(-1)!, bank);
			}
			const stored = async (userId: string) => [
				await prisma.account.findMany({
					where: { userId },
					orderBy: { id: 'asc' },
					select: { providerAccountId: true }
				}),
				await prisma.transaction.findMany({
					where: { userId },
					orderBy: { id: 'asc' },
					select: { dedupeKey: true }
				})
			];
			const [mine, theirs] = [await stored(members[0]), await stored(members[1])];
			bank.hidesStableIds = false;
			await sync(members[0], connections[0], bank);
			expect(await stored(members[1])).toEqual(theirs);
			// Calibration: the same sync did change the member's own.
			expect(await stored(members[0])).not.toEqual(mine);
		});
	});

	it('leaves out an account the member left out, names it, and catches up once it is back', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		const connectionId = await consent(userId, bank);
		await sync(userId, connectionId, bank);

		bank.consents = [CHECKING];
		await consent(userId, bank, connectionId);
		bank.read.length = 0;
		const partial = await sync(userId, connectionId, bank, LATER);
		expect(partial).toMatchObject({ outcome: 'synced', skippedAccounts: [SAVINGS_NAME] });
		expect(bank.read).toEqual([CHECKING]);

		bank.consents = [CHECKING, SAVINGS];
		await consent(userId, bank, connectionId);
		const whole = await sync(userId, connectionId, bank, LATER);
		expect(whole).toMatchObject({ outcome: 'synced' });
		expect(whole).not.toHaveProperty('skippedAccounts');
		// Two months of savings were missed: the days a cursor moved by the partial sync would skip.
		expect(await ledger(userId)).toEqual(await neverRenewed(LATER));
	});

	it('asks for a renewal when the consent covers none of the accounts', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		bank.consents = [SAVINGS];
		const connectionId = await consent(userId, bank);
		await prisma.account.updateMany({
			where: { userId },
			data: { providerAccountId: 'stable:another-members-account' }
		});
		bank.read.length = 0;
		expect(await sync(userId, connectionId, bank)).toEqual({ outcome: 'error' });
		expect(bank.read).toEqual([]);
		expect(
			await prisma.bankConnection.findFirstOrThrow({
				where: { id: connectionId, userId },
				select: { status: true, lastSyncError: true }
			})
		).toEqual({ status: 'error', lastSyncError: 'account_outside_consent' });
	});

	it('never merges two accounts the bank gives one stable id, nor doubles their rows', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		bank.stableIds = { [CHECKING]: 'shared', [SAVINGS]: 'shared' };
		const connectionId = await consent(userId, bank);
		expect(await sync(userId, connectionId, bank)).toMatchObject({ outcome: 'synced' });
		const before = await ledger(userId);
		expect(before).toEqual(await neverRenewed());

		await consent(userId, bank, connectionId);
		bank.read.length = 0;
		expect(await sync(userId, connectionId, bank)).toEqual({ outcome: 'error' });
		expect(bank.read).toEqual([]);
		expect(await ledger(userId)).toEqual(before);
	});

	it('stops when an account known alone now shares its stable id', async () => {
		const userId = await makeUser();
		const bank = new RenewingBank();
		bank.stableIds = { [CHECKING]: 'shared', [SAVINGS]: 'shared' };
		bank.consents = [CHECKING];
		const connectionId = await consent(userId, bank);
		await sync(userId, connectionId, bank);
		const before = await ledger(userId);

		bank.consents = [CHECKING, SAVINGS];
		await consent(userId, bank, connectionId);
		bank.read.length = 0;
		expect(await sync(userId, connectionId, bank)).toEqual({ outcome: 'error' });
		expect(bank.read).toEqual([]);
		expect(await ledger(userId)).toEqual(before);
	});

	it.each([
		['type', { cashAccountType: 'CACC' }, { cashAccountType: 'SVGS' }],
		['currency', { currency: 'EUR' }, { currency: 'USD' }]
	])(
		'never files one account under another of the same stable id and another %s',
		async (_, checking, savings) => {
			const userId = await makeUser();
			const bank = new RenewingBank();
			bank.stableIds = { [CHECKING]: 'shared', [SAVINGS]: 'shared' };
			bank.described = { [CHECKING]: checking, [SAVINGS]: savings };
			bank.consents = [CHECKING];
			const connectionId = await consent(userId, bank);
			await sync(userId, connectionId, bank);
			const before = await ledger(userId);

			// Never both in one session, so nothing but what the bank says of them tells them apart.
			bank.consents = [SAVINGS];
			await consent(userId, bank, connectionId);
			bank.read.length = 0;
			expect(await sync(userId, connectionId, bank)).toEqual({ outcome: 'error' });
			expect(bank.read).toEqual([]);
			expect(await ledger(userId)).toEqual(before);
		}
	);
});
