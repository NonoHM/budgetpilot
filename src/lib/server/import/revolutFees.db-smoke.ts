import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { backupExportSchema } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { applyKindSign, getTransactionKind } from '$lib/domain/transaction';
import { buildCategoryNatureMap, mapTransactionWithNature } from '$lib/server/transactions/nature';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { describeIncomingBatch, findCollidingBatch } from './collision';
import { parseCsvTransactions } from './csv';
import {
	createImportBatch,
	persistImportedTransactions,
	resolveImportBucketAccount
} from './persist';

/**
 * #1659, the repair: an account imported before fees were stored is completed by importing the
 * same statement again. The original rows keep their keys, so only the missing fees land.
 */

const HEADER =
	'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance';
/** Invented. Two equal fees on one day, so their rows differ by their ordinal alone. */
const ROWS: Array<[label: string, amount: string, fee: string, balance: string]> = [
	['Topup', '100.00', '0.00', '100.00'],
	['Cash', '-20.00', '1.50', '78.50'],
	['To Alice', '-20.00', '1.50', '57.00'],
	['Shop', '-7.00', '0.00', '50.00']
];
const CLOSING_CENTS = 5_000;

function statement(withBalance: boolean): string {
	const lines = ROWS.map(([label, amount, fee, balance]) =>
		[
			'CARD_PAYMENT',
			'Current',
			'2026-03-14 10:00:00',
			'2026-03-14 10:00:00',
			label,
			amount,
			fee,
			'EUR',
			'COMPLETED',
			withBalance ? balance : ''
		].join(',')
	);
	return [HEADER, ...lines].join('\n');
}

let userId = '';
let accountId = '';

async function openAccount(name: string): Promise<string> {
	return (await resolveImportBucketAccount({ userId, name, source: 'revolut' })).accountId;
}

beforeEach(async () => {
	overwriteGetLocale(() => 'fr');
	const user = await prisma.user.create({
		data: { email: `revolut-fee-${randomUUID()}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	userId = user.id;
	accountId = await openAccount('Revolut A');
});

async function importStatement(withBalance: boolean) {
	const parsed = parseCsvTransactions(statement(withBalance), { profile: 'revolut' });
	expect(parsed.invalidRows).toStrictEqual([]);
	const importBatchId = await createImportBatch({
		userId,
		accountId,
		source: 'revolut',
		fileName: 'statement.csv',
		profile: 'revolut',
		rowCount: parsed.summary.totalRows,
		invalidRows: parsed.summary.invalidRows,
		period: parsed.summary.period
	});
	const { importedRows, duplicateRows } = await persistImportedTransactions({
		userId,
		accountId,
		importBatchId,
		source: 'revolut',
		transactions: parsed.transactions
	});
	return { importedRows, duplicateRows };
}

/** Every column, without the symbol the client puts on each row, which no two reads share. */
async function storedRows(ids?: string[]) {
	const rows = await prisma.transaction.findMany({
		where: { userId, accountId, ...(ids ? { id: { in: ids } } : {}) },
		orderBy: { id: 'asc' }
	});
	return rows.map((row) => ({ id: row.id, columns: Object.fromEntries(Object.entries(row)) }));
}

async function storedSum(): Promise<number> {
	const rows = await prisma.transaction.findMany({ where: { userId, accountId } });
	return rows.reduce(
		(sum, row) => sum + applyKindSign(row.amountCents, getTransactionKind(row)),
		0
	);
}

describe('importing the same Revolut statement again after the fee fix', () => {
	it('adds the missing fees once, and the account then equals the balance column', async () => {
		// The rows as they were stored before: without a balance nothing is proven, which is the old
		// reading, amounts alone. 3,00 too much, the two fees.
		expect(await importStatement(false)).toStrictEqual({ importedRows: 4, duplicateRows: 0 });
		expect(await storedSum()).toBe(CLOSING_CENTS + 300);
		const before = await storedRows();

		expect(await importStatement(true)).toStrictEqual({ importedRows: 2, duplicateRows: 4 });
		expect(await storedSum()).toBe(CLOSING_CENTS);
		// Every column of the original rows is as it was, the notes and the key included.
		expect(await storedRows(before.map(({ id }) => id))).toStrictEqual(before);

		expect(await importStatement(true)).toStrictEqual({ importedRows: 0, duplicateRows: 6 });
		expect(await storedSum()).toBe(CLOSING_CENTS);
	});
});

describe('the same statement read in the two languages of one member', () => {
	it('stores no fee twice, before and after a restore', async () => {
		expect(await importStatement(true)).toStrictEqual({ importedRows: 6, duplicateRows: 0 });

		overwriteGetLocale(() => 'en');
		expect(await importStatement(true)).toStrictEqual({ importedRows: 0, duplicateRows: 6 });

		const exported = await buildBackupExport(userId);
		await restoreBackup(userId, backupExportSchema.parse(JSON.parse(JSON.stringify(exported))));
		accountId = await openAccount('Revolut A');

		expect(await importStatement(true)).toStrictEqual({ importedRows: 0, duplicateRows: 6 });
		expect(await storedSum()).toBe(CLOSING_CENTS);
	});

	it('names the fee in the language of the import', async () => {
		overwriteGetLocale(() => 'en');
		await importStatement(true);

		expect(await prisma.transaction.count({ where: { userId, label: 'Bank fee' } })).toBe(2);
	});
});

describe('a transfer rule on the merchant, or on the bank', () => {
	it.each(['To Alice', 'Revolut'])('on « %s » leaves the fee in spending', async (matchText) => {
		await prisma.categoryRule.create({
			data: {
				userId,
				name: 'Alice',
				matchText,
				targetCategory: 'Transfers',
				targetNature: 'transfer'
			}
		});
		await prisma.category.create({
			data: { userId, name: 'Transfers', nameKey: computeNameKey('Transfers') }
		});

		await importStatement(true);

		const rows = await prisma.transaction.findMany({
			where: { userId, label: { in: ['To Alice', 'Frais bancaires'] } },
			include: { category: true },
			orderBy: { label: 'asc' }
		});
		expect(
			rows.map((row) => [
				row.label,
				mapTransactionWithNature(row, buildCategoryNatureMap([])).nature
			])
		).toStrictEqual([
			['Frais bancaires', 'spending'],
			['Frais bancaires', 'spending'],
			['To Alice', matchText === 'To Alice' ? 'transfer' : 'spending']
		]);
	});
});

describe('the duplicate-statement warning, for the same statement in another account', () => {
	async function collisionInAnotherAccount() {
		const { transactions, summary } = parseCsvTransactions(statement(true), {
			profile: 'revolut'
		});
		const incoming = describeIncomingBatch(transactions, summary.period, {
			accountId: await openAccount('Revolut B'),
			source: 'revolut',
			currency: 'EUR',
			exponent: 2,
			providerAccountId: null
		});
		return findCollidingBatch(userId, incoming);
	}

	it('names an import made before fees were stored', async () => {
		await importStatement(false);

		expect(await collisionInAnotherAccount()).toMatchObject({ transactionCount: 4 });
	});

	it('names it still once the missing fees were added', async () => {
		await importStatement(false);
		await importStatement(true);

		expect(await collisionInAnotherAccount()).toMatchObject({ transactionCount: 4 });
	});

	it('names an import made with its fees', async () => {
		await importStatement(true);

		expect(await collisionInAnotherAccount()).toMatchObject({ transactionCount: 6 });
	});

	it('names it in the same account when only the fee is worded alike', async () => {
		await importStatement(true);
		const reworded = statement(true)
			.replaceAll('Topup', 'Recharge')
			.replaceAll('To Alice', 'Vers Alice')
			.replaceAll('Cash', 'Retrait')
			.replaceAll('Shop', 'Boutique');
		const { transactions, summary } = parseCsvTransactions(reworded, { profile: 'revolut' });
		const incoming = describeIncomingBatch(transactions, summary.period, {
			accountId,
			source: 'revolut',
			currency: 'EUR',
			exponent: 2,
			providerAccountId: null
		});

		expect(await findCollidingBatch(userId, incoming)).toMatchObject({ transactionCount: 6 });
	});

	it('says nothing about a statement of the same days with other money', async () => {
		await importStatement(false);
		await prisma.transaction.updateMany({
			where: { userId, label: 'Shop' },
			data: { amountCents: 701 }
		});

		expect(await collisionInAnotherAccount()).toBeNull();
	});
});
