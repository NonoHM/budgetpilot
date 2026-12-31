import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The client writes `Transaction.labelFolded` beside every label (searchTextColumn.ts). Prisma runs
 * that code neither for raw SQL nor for a row created through a relation, and such a row would be
 * missing from every search with nothing to show it. That the client does write it is proved on the
 * three engines, in transactions/searchText.db-smoke.ts.
 */
const NESTED =
	/\b(transactions?|transferPair|transferPairOf)\s*:\s*\{\s*(create|connectOrCreate|upsert|update)/;
const RAW =
	/\b(insert|replace)\s+into\s+["`\\]*Transaction\b|\bupdate\s+["`\\]*Transaction\b["`\\]*\s+set\s+[^;]*\blabel\b["`\\]*\s*=/i;

const files = execFileSync('git', ['ls-files', 'src', 'scripts'], { encoding: 'utf8' })
	.split('\n')
	// Its `transaction: { create… }` are the hooks themselves.
	.filter((file) => file !== 'src/lib/server/database/searchTextColumn.ts')
	.filter((file) => /\.(ts|mjs|js|svelte)$/.test(file) && !/\.(spec|db-smoke)\.ts$/.test(file));

describe('no writer goes around the search text', () => {
	it('recognises both ways around', () => {
		expect('transactions: { updateMany: {} }').toMatch(NESTED);
		expect('transferPair: { create: {} }').toMatch(NESTED);
		expect(`UPDATE "Transaction" SET "label" = 'x'`).toMatch(RAW);
		expect('data: { transactions: { create: [] } }').toMatch(NESTED);
		expect('transactions: {\n\tcreateMany: {} }').toMatch(NESTED);
		expect('INSERT INTO "Transaction" VALUES').toMatch(RAW);
		expect('insert into \\`Transaction\\` values').toMatch(RAW);
		expect('INSERT INTO "TransactionTag"').not.toMatch(RAW);
		expect(files.length).toBeGreaterThan(300);
	});

	it('finds neither in the sources', () => {
		const around = files.filter((file) => {
			const source = readFileSync(file, 'utf8');
			return NESTED.test(source) || RAW.test(source);
		});
		expect(around).toEqual([]);
	});
});
