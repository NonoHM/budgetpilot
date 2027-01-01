import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import {
	completeBankAuthorization,
	startBankAuthorization,
	syncBankConnection
} from '$lib/server/banking/sync/service';
import { MockBankConnector } from '$lib/server/banking/connectors/mock';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import { resolveImportBucketAccount } from '$lib/server/import/persist';
import { moveProviderKeys } from '$lib/server/import/providerKeys';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions as historyActions } from './+page.server';
import { actions as importActions } from '../import/+page.server';
import { actions as columnActions } from '../import/columns/+page.server';
import { actions as transactionActions } from '../transactions/+page.server';

/**
 * #1870: a bank or file transaction that the member deleted came back at the next sync, whose window
 * starts 7 days before the last one, or at the next import of the same file. Driven through the page's
 * own delete, the import route and the sync service.
 */

const STATEMENT = [
	'date,label,amount',
	'2026-06-01,Boulangerie Mercier,-4.20',
	'2026-06-02,Metro,-2.15',
	'2026-06-02,Metro,-2.15',
	'2026-06-03,Virement salaire,1850.00'
].join('\n');

const ORIGIN = 'http://localhost:4183';
const SYNC_ENV = {
	BANK_SYNC_ENABLED: 'true',
	BANK_SYNC_REDIRECT_ALLOWED_ORIGINS: ORIGIN
} as unknown as NodeJS.ProcessEnv;
const FIRST_SYNC = new Date('2026-07-19T08:00:00.000Z');
const NEXT_SYNC = new Date('2026-07-20T08:00:00.000Z');

beforeAll(() => {
	env.TOTP_ENCRYPTION_KEY ??= '0123456789abcdef'.repeat(4);
	env.RATE_LIMIT_HASH_SECRET ??= 'b2'.repeat(32);
});

let userId: string;
const freshUser = async () =>
	(
		await prisma.user.create({
			data: { email: `deleted-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
		})
	).id;
beforeEach(async () => {
	userId = await freshUser();
});

const post = (fields: Record<string, string | File>, as = userId) => {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	return requestEvent({
		locals: { user: { id: as } },
		request: new Request('http://localhost/', { method: 'POST', body }),
		getClientAddress: () => `client-${as}`
	}) as never;
};
const importFile = async (text = STATEMENT) =>
	(await importActions.default!(
		post({ csvFile: new File([text], 'releve.csv', { type: 'text/csv' }) })
	)) as { importResult: { importedRows: number; duplicateRows: number; leftOutIds: string[] } };
const bringBack = (ids: string[], from: string, as = userId) =>
	historyActions.bringBackDeleted!(post({ ids: ids.join(','), from }, as));
const deletions = (of = userId) => prisma.deletedTransaction.findMany({ where: { userId: of } });
const restore = async (from: string, to: string) => {
	// Through the file and its validator, as a member's own upload goes.
	const read = parseBackupExport(JSON.parse(JSON.stringify(await buildBackupExport(from))));
	if (!read.success) throw read.error;
	await restoreBackup(to, read.data);
};
const remove = async (id: string) =>
	expect(await transactionActions.deleteTransaction!(post({ transactionId: id }))).toEqual({
		deleteSuccess: true
	});
const stored = async (where = {}) =>
	prisma.transaction.findMany({
		where: { userId, ...where },
		orderBy: [{ date: 'asc' }, { dedupeKey: 'asc' }, { id: 'asc' }]
	});
const labels = async () => (await stored()).map(({ label }) => label);

async function connect(): Promise<{ id: string; connector: MockBankConnector }> {
	const connector = new MockBankConnector();
	const options = { env: SYNC_ENV, getConnector: () => connector };
	const { authorizationUrl } = await startBankAuthorization(
		{
			userId,
			provider: 'mock',
			aspspName: 'Banque Fictive Démo',
			aspspCountry: 'FR',
			origin: ORIGIN
		},
		options
	);
	const state = new URL(authorizationUrl).searchParams.get('state')!;
	const { connectionId } = await completeBankAuthorization(
		{ userId, params: { state, code: 'db-smoke-code' } },
		options
	);
	return { id: connectionId, connector };
}
const sync = async ({ id, connector }: Awaited<ReturnType<typeof connect>>, at: Date) => {
	const result = await syncBankConnection(
		{ userId, connectionId: id },
		{ env: SYNC_ENV, now: () => at, getConnector: () => connector }
	);
	if (result.outcome !== 'synced') throw new Error(result.outcome);
	return result;
};

describe('a deleted transaction stays deleted', () => {
	it('when the same file is imported again', async () => {
		await importFile();
		await remove((await stored({ label: 'Boulangerie Mercier' }))[0].id);

		const { importResult } = await importFile();
		expect(await labels()).toEqual(['Metro', 'Metro', 'Virement salaire']);
		expect(importResult).toMatchObject({ importedRows: 0, duplicateRows: 4 });
		expect(importResult.leftOutIds).toEqual((await deletions()).map(({ id }) => id));
		expect(importResult.leftOutIds).toHaveLength(1);
	});

	it.each([0, 1])('and its identical twin stays, whichever of the two goes (%i)', async (which) => {
		await importFile();
		const twins = await stored({ label: 'Metro' });
		await remove(twins[which].id);

		await importFile();
		expect((await stored({ label: 'Metro' })).map(({ id }) => id)).toEqual([twins[1 - which].id]);
	});

	it('when the bank is read again over the days both syncs cover', async () => {
		const bank = await connect();
		await sync(bank, FIRST_SYNC);
		// The 15th is inside the overlap of the second sync.
		const [row] = await stored({ date: new Date('2026-07-15T00:00:00.000Z') });
		await remove(row.id);
		const left = await stored();

		const result = await sync(bank, NEXT_SYNC);
		expect((await stored()).map(({ id }) => id)).toEqual(left.map(({ id }) => id));
		expect(result.importedRows).toBe(0);
	});
});

describe('a file read another way', () => {
	let accountId: string;
	beforeEach(async () => {
		const name = 'Compte courant';
		accountId = (await resolveImportBucketAccount({ userId, name, source: 'csv' })).accountId;
	});
	const read = async (text: string, fields: Record<string, string>) => {
		const answer = (await columnActions.default!(
			post({
				csvFile: new File([text], 'releve.csv', { type: 'text/csv' }),
				accountId,
				dateIndex: '0',
				confirmCollision: '1',
				...fields
			})
		)) as {
			importResult: { importedRows: number; leftOutIds: string[]; batchId: string };
			replaced: { kind: string } | null;
		};
		expect(answer.importResult, JSON.stringify(answer)).toBeDefined();
		return answer;
	};

	it('with the other answer on its amounts, leaves it out like its siblings', async () => {
		const unsigned = 'date,label,amount\n2026-06-24,CB A,24.90\n2026-06-22,CB B,39.99';
		const columns = { labelIndex: '1', amountIndex: '2' };
		await read(unsigned, { ...columns, amountSign: 'in' });
		await remove((await stored({ label: 'CB A' }))[0].id);

		const { importResult } = await read(unsigned, { ...columns, amountSign: 'out' });
		expect(importResult).toMatchObject({ importedRows: 0, leftOutIds: [expect.any(String)] });
		expect(await labels()).toEqual(['CB B']);
	});

	it('never costs a row that the new reading only found stored', async () => {
		// CB B reads the same by both dates, so the new import holds CB C alone.
		const text = [
			'date,value,label,amount',
			'2026-06-01,2026-06-01,CB A,-10.00',
			'2026-06-02,2026-06-02,CB B,-20.00',
			'2026-06-03,2026-06-05,CB C,-30.00'
		].join('\n');
		const columns = { labelIndex: '2', amountIndex: '3' };
		const first = await read(text, columns);
		await remove((await stored({ label: 'CB A' }))[0].id);

		const corrected = await read(text, {
			...columns,
			dateIndex: '1',
			replaceBatchId: first.importResult.batchId
		});
		expect(corrected.importResult.leftOutIds).toHaveLength(1);
		expect(corrected.replaced).toMatchObject({ kind: 'withheld' });
		expect(await labels()).toEqual(['CB B', 'CB C', 'CB C']);
	});
});

describe('what keeps it out', () => {
	it('is no label and no amount: a hash and a day', async () => {
		await importFile();
		const [row] = await stored({ label: 'Boulangerie Mercier' });
		await remove(row.id);
		expect(await deletions()).toEqual([
			{
				id: expect.any(String),
				userId,
				accountId: row.accountId,
				keyHash: expect.stringMatching(/^[0-9a-f]{64}$/),
				date: row.date
			}
		]);
	});

	it('is nothing for a transaction that no file brought, nor for a whole import', async () => {
		await importFile();
		const [byHand] = await stored({ label: 'Virement salaire' });
		await prisma.transaction.update({
			where: { id: byHand.id },
			data: { source: 'manual', dedupeKey: null, dedupeKeyHash: null }
		});
		await remove(byHand.id);
		await expect(
			historyActions.cancel!(post({ batchId: byHand.importBatchId! }))
		).rejects.toMatchObject({ status: 303 });
		expect(await deletions()).toEqual([]);
		expect(await stored()).toEqual([]);

		expect((await importFile()).importResult.importedRows).toBe(4);
	});

	it('is of one account: the same payment in another one is not left out', async () => {
		const bank = await connect();
		await sync(bank, FIRST_SYNC);
		const day = { date: new Date('2026-07-15T00:00:00.000Z') };
		const [row] = await stored(day);
		await remove(row.id);
		const other = await prisma.account.findFirstOrThrow({
			where: { userId, id: { not: row.accountId } }
		});
		await prisma.deletedTransaction.updateMany({
			where: { userId },
			data: { accountId: other.id }
		});

		expect((await sync(bank, NEXT_SYNC)).leftOutIds).toBeUndefined();
		expect(await stored(day)).toHaveLength(1);
	});

	it("is of one member: the same file in another's hands is whole", async () => {
		await importFile();
		for (const { id } of await stored()) await remove(id);
		userId = await freshUser();
		expect((await importFile()).importResult).toMatchObject({ importedRows: 4, leftOutIds: [] });
	});

	/** A bank that gives references, and whose ids for the accounts change at a renewed consent. */
	class ReferencingBank extends MockBankConnector {
		suffix = '';
		override async listAccounts(connection: Parameters<MockBankConnector['listAccounts']>[0]) {
			const accounts = await super.listAccounts(connection);
			return accounts.map((account) => ({ ...account, id: account.id + this.suffix }));
		}
		override async fetchTransactions(
			...[connection, accountId, range]: Parameters<MockBankConnector['fetchTransactions']>
		) {
			const id = accountId.slice(0, accountId.length - this.suffix.length);
			const rows = await super.fetchTransactions(connection, id, range);
			return rows.map((row) => ({
				...row,
				metadata: { ...row.metadata, reference: `REF ${row.date} ${row.amountCents}` }
			}));
		}
	}

	it('holds when the bank gives the account another id, at a renewed consent', async () => {
		const bank = { id: (await connect()).id, connector: new ReferencingBank() };
		await sync(bank, FIRST_SYNC);
		const day = { date: new Date('2026-07-15T00:00:00.000Z') };
		const [row] = await stored(day);
		expect(row.dedupeKey!.split('|')).toHaveLength(4);
		await remove(row.id);
		bank.connector.suffix = '-renewed';
		await prisma.$transaction(async (tx) => {
			for (const { id, providerAccountId } of await tx.account.findMany({ where: { userId } })) {
				const renewed = `${providerAccountId}-renewed`;
				await tx.account.update({ where: { id }, data: { providerAccountId: renewed } });
				await moveProviderKeys(tx, userId, providerAccountId!, renewed);
			}
		});

		expect((await sync(bank, NEXT_SYNC)).leftOutIds).toHaveLength(1);
		expect(await stored(day)).toEqual([]);
	});

	it.each([0, 1])(
		'goes with a backup, and the twin that stays keeps its number (%i)',
		async (which) => {
			await importFile();
			const twins = await stored({ label: 'Metro' });
			await remove(twins[which].id);
			await restore(userId, userId);
			expect(await deletions()).toHaveLength(1);

			const { importResult } = await importFile();
			expect(await labels()).toEqual(['Boulangerie Mercier', 'Metro', 'Virement salaire']);
			expect(importResult).toMatchObject({ importedRows: 0, duplicateRows: 4 });
			expect(importResult.leftOutIds).toHaveLength(1);
		}
	);

	it('is replaced by a restore, like the rest', async () => {
		await importFile();
		const whole = await buildBackupExport(userId);
		await remove((await stored({ label: 'Boulangerie Mercier' }))[0].id);
		await restoreBackup(userId, whole);
		expect(await deletions()).toEqual([]);
		expect(await stored()).toHaveLength(4);
	});
});

describe('bringing it back', () => {
	it('adds it at the next import of the file', async () => {
		await importFile();
		await remove((await stored({ label: 'Boulangerie Mercier' }))[0].id);
		const { importResult } = await importFile();

		expect(await bringBack(importResult.leftOutIds, 'file')).toEqual({ broughtBack: 1 });
		expect((await importFile()).importResult).toMatchObject({ importedRows: 1, leftOutIds: [] });
		expect(await labels()).toEqual(['Boulangerie Mercier', 'Metro', 'Metro', 'Virement salaire']);
		// Sent twice: nothing more to forget.
		expect(await bringBack(importResult.leftOutIds, 'file')).toEqual({ broughtBack: 0 });
	});

	it('adds it at the next sync', async () => {
		const bank = await connect();
		await sync(bank, FIRST_SYNC);
		const day = { date: new Date('2026-07-15T00:00:00.000Z') };
		await remove((await stored(day))[0].id);
		const { leftOutIds } = await sync(bank, NEXT_SYNC);
		expect(leftOutIds).toHaveLength(1);

		expect(await bringBack(leftOutIds!, 'bank')).toEqual({ broughtBack: 1 });
		expect((await sync(bank, new Date('2026-07-21T08:00:00.000Z'))).importedRows).toBe(1);
		expect(await stored(day)).toHaveLength(1);
	});

	it.each([
		['bank', '2026-07-17T00:00:00.000Z'],
		['file', NEXT_SYNC.toISOString()]
	])('moves the next sync back to its day only from a sync (%s)', async (from, expected) => {
		const bank = await connect();
		await sync(bank, FIRST_SYNC);
		const [row] = await stored();
		await remove(row.id);
		await sync(bank, NEXT_SYNC);
		await prisma.deletedTransaction.updateMany({
			where: { userId },
			data: { date: new Date('2026-07-10T00:00:00.000Z') }
		});
		const ids = (await deletions()).map(({ id }) => id);
		await bringBack(ids, from);
		const { lastCompleteSyncAt } = await prisma.bankConnection.findFirstOrThrow({
			where: { userId }
		});
		expect(lastCompleteSyncAt?.toISOString()).toBe(expected);
	});

	it('does nothing for the deletions of another member', async () => {
		await importFile();
		await remove((await stored({ label: 'Boulangerie Mercier' }))[0].id);
		const ids = (await deletions()).map(({ id }) => id);
		expect(await bringBack(ids, 'file', await freshUser())).toEqual({ broughtBack: 0 });
		expect(await deletions()).toHaveLength(1);
	});

	it.each([
		['', 'file'],
		['!!', 'file'],
		['abcdefgh', 'elsewhere']
	])('refuses « %s » from « %s »', async (ids, from) => {
		expect(await bringBack([ids], from)).toMatchObject({ status: 400 });
	});
});
