import { beforeAll, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import {
	createImportBatch,
	persistImportedTransactions,
	resolveImportBucketAccount
} from './persist';
import type { ImportedTransaction } from './types';

/**
 * #1751: an imported transaction and its split are written together, or neither is. Before, the
 * transaction stayed alone when its parts failed, and the next import skipped it as a duplicate: its
 * split was lost for good. On a real engine, because PostgreSQL ends a transaction at its first
 * unique violation and the duplicate branch has to run after the rollback.
 */

let userId = '';
beforeAll(async () => {
	const email = `split-with-row-${crypto.randomUUID()}@example.test`;
	({ id: userId } = await prisma.user.create({ data: { email, passwordHash: 'x' } }));
});

const PARTS = [
	{ category: 'Alimentation', amountCents: -600 },
	{ category: 'Loisirs', amountCents: -400 }
];

function shop(label: string, splitParts?: ImportedTransaction['splitParts']): ImportedTransaction {
	return {
		id: label,
		date: '2026-08-01',
		label,
		amountCents: -1000,
		category: 'Courses',
		source: 'csv',
		exponent: 2,
		metadata: { type: 'expense', reference: '', notes: '' },
		...(splitParts && { splitParts })
	};
}

async function importInto(accountId: string, transactions: ImportedTransaction[]) {
	const importBatchId = await createImportBatch({
		userId,
		accountId,
		source: 'csv',
		fileName: 'split.csv',
		profile: 'maison',
		rowCount: transactions.length,
		invalidRows: 0,
		period: { from: null, to: null }
	});
	return persistImportedTransactions({
		userId,
		accountId,
		importBatchId,
		source: 'csv',
		transactions
	});
}

const bucket = async () =>
	(await resolveImportBucketAccount({ userId, name: crypto.randomUUID(), source: 'csv' }))
		.accountId;

const stored = async (accountId: string) =>
	(
		await prisma.transaction.findMany({
			where: { userId, accountId },
			select: {
				label: true,
				splits: {
					orderBy: { position: 'asc' },
					select: { amountCents: true, category: { select: { name: true } } }
				}
			},
			orderBy: { label: 'asc' }
		})
	).map(({ label, splits }) => ({
		label,
		parts: splits.map((part) => [part.category.name, Number(part.amountCents)])
	}));

const WHOLE = [
	['Alimentation', 600],
	['Loisirs', 400]
];

it('leaves no transaction when its parts fail, and the next import brings both', async () => {
	const accountId = await bucket();
	// One part alone is refused once the transaction is written.
	const cut = [shop('A'), shop('B', [{ category: 'Loisirs', amountCents: -1000 }])];
	await expect(importInto(accountId, cut)).rejects.toMatchObject({
		failure: { kind: 'failed', landedRows: 1 }
	});
	expect(await stored(accountId)).toEqual([{ label: 'A', parts: [] }]);

	const again = await importInto(accountId, [shop('A'), shop('B', PARTS)]);
	expect(again).toMatchObject({ importedRows: 1, duplicateRows: 1 });
	expect(await stored(accountId)).toEqual([
		{ label: 'A', parts: [] },
		{ label: 'B', parts: WHOLE }
	]);
});

it('still counts a split row already stored as a duplicate, and goes on', async () => {
	const accountId = await bucket();
	await importInto(accountId, [shop('A', PARTS)]);
	const again = await importInto(accountId, [shop('A', PARTS), shop('B', PARTS)]);
	expect(again).toMatchObject({ importedRows: 1, duplicateRows: 1 });
	expect(await stored(accountId)).toEqual([
		{ label: 'A', parts: WHOLE },
		{ label: 'B', parts: WHOLE }
	]);
});

it('stores each row once with its parts when the same file is imported twice at once', async () => {
	const accountId = await bucket();
	const rows = Array.from({ length: 12 }, (_, index) => shop(`R${index + 10}`, PARTS));
	const both = await Promise.all([importInto(accountId, rows), importInto(accountId, rows)]);

	expect(both[0].importedRows + both[1].importedRows).toBe(12);
	expect(both[0].duplicateRows + both[1].duplicateRows).toBe(12);
	expect(await stored(accountId)).toEqual(rows.map(({ label }) => ({ label, parts: WHOLE })));
});

it('imports two different files at once, each row with the parts it has', async () => {
	const accounts = [await bucket(), await bucket()];
	const rows = (name: string) =>
		Array.from({ length: 60 }, (_, index) =>
			shop(`${name}${index + 10}`, index % 3 ? PARTS : undefined)
		);
	const files = [rows('L'), rows('M')];
	const sent = await Promise.all(files.map((file, index) => importInto(accounts[index], file)));

	expect(sent.map(({ importedRows }) => importedRows)).toEqual([60, 60]);
	for (const [index, file] of files.entries()) {
		expect(await stored(accounts[index])).toEqual(
			file.map(({ label, splitParts }) => ({ label, parts: splitParts ? WHOLE : [] }))
		);
	}
});
