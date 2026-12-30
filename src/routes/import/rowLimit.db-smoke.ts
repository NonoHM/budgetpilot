import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { prisma } from '$lib/server/db';
import { answerKeyFor } from '$lib/server/import/answerBinding';
import { createStatementAccount } from '$lib/server/accounts/service';
import { SETTINGS } from '$lib/server/env/settings';
import { requestEvent } from '$lib/testing/requestEvent';
import { actions as importActions } from './+page.server';
import { actions as columnsActions } from './columns/+page.server';

/**
 * #1784: a file AT the announced limit imports, through the routes a browser posts to.
 *
 * SQLite refuses a query of about 1 000 host parameters (P2029). Two queries of an import carried one
 * per row: the « already here? » count before the write (a 500 from 997 rows, nothing written), and
 * the rules after it (from 994 rows, every row saved and no rule applied). So the size here is
 * the most rows an operator may allow (#1738) through one door, and the default through the other,
 * read from the registry: raising either raises this test.
 *
 * Breaks, each red alone on SQLite: `collision.ts` counting every hash in one `in`; `persist.ts`
 * handing the rules one id per row; `rules.ts` ignoring the batch it is given.
 */

const RULE_TARGET = 'Loisirs';

function statement(rows: number, prefix: string, header = 'date,label,amount'): string {
	const lines = Array.from(
		{ length: rows },
		(_, i) => `2026-05-${String((i % 28) + 1).padStart(2, '0')},${prefix} FICTIF ${i},-${i + 1}.00`
	);
	return [header, ...lines].join('\n');
}

function eventOf(userId: string, fields: Record<string, string | File>) {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return requestEvent({
		locals: { user: { id: userId } },
		request: new Request('http://localhost/import', { method: 'POST', body }),
		// One address per user: the import limiter counts per address.
		getClientAddress: () => `client-${userId}`
	});
}

function fileOf(text: string): File {
	return new File([text], 'releve.csv', { type: 'text/csv' });
}

const DOORS = [
	{
		name: '/import',
		rows: SETTINGS.BP_IMPORT_MAX_ROWS.max,
		post: async (userId: string, accountId: string, rows: number, prefix: string) => {
			const file = fileOf(statement(rows, prefix));
			return importActions.default!(
				eventOf(userId, { csvFile: file, accountId, answersFor: await answerKeyFor(file) })
			);
		}
	},
	{
		name: '/import/columns',
		rows: SETTINGS.BP_IMPORT_MAX_ROWS.default,
		post: async (userId: string, accountId: string, rows: number, prefix: string) =>
			columnsActions.default!(
				eventOf(userId, {
					csvFile: fileOf(statement(rows, prefix, 'poste_1,poste_2,poste_3')),
					dateIndex: '0',
					labelIndex: '1',
					amountIndex: '2',
					remember: 'false',
					accountId
				})
			)
	}
] as const;

async function seedUser() {
	const user = await prisma.user.create({
		data: { email: `row-limit-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	await prisma.category.create({
		data: { userId: user.id, name: RULE_TARGET, nameKey: computeNameKey(RULE_TARGET) }
	});
	await prisma.categoryRule.create({
		data: {
			userId: user.id,
			name: 'Fictif',
			matchText: 'FICTIF',
			targetCategory: RULE_TARGET
		}
	});
	const account = await createStatementAccount({ userId: user.id, name: 'Compte courant' });
	return { userId: user.id, accountId: account.id };
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'c4'.repeat(32);
});

describe.each(DOORS)('a statement of $rows rows through $name', ({ post, rows }) => {
	beforeAll(() => vi.stubEnv('BP_IMPORT_MAX_ROWS', String(rows)));
	afterAll(() => vi.unstubAllEnvs());

	it('imports every row, applies the rules to every row, and knows them all the second time', async () => {
		const { userId, accountId } = await seedUser();
		// One row already there, so the account exists for the « already here? » query to look into.
		await post(userId, accountId, 1, 'AVANT');
		// The member cleared its category since: an import files its own rows, never this one.
		const before = { userId, label: { startsWith: 'AVANT' } };
		await prisma.transaction.updateMany({ where: before, data: { manualCategory: null } });

		await post(userId, accountId, rows, 'LIMITE');

		const stored = { userId, label: { startsWith: 'LIMITE' } };
		expect(await prisma.transaction.count({ where: stored })).toBe(rows);
		expect(
			await prisma.transaction.count({ where: { ...stored, manualCategory: RULE_TARGET } })
		).toBe(rows);
		expect(await prisma.transaction.count({ where: { ...before, manualCategory: null } })).toBe(1);

		await post(userId, accountId, rows, 'LIMITE');

		expect(await prisma.transaction.count({ where: stored })).toBe(rows);
		const last = await prisma.importBatch.findFirstOrThrow({
			where: { userId, importedRows: 0 },
			select: { duplicateRows: true }
		});
		expect(last.duplicateRows).toBe(rows);
	}, 240_000);
});
