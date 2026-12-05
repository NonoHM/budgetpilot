import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { createImportBatch, persistImportedTransactions } from '$lib/server/import/persist';
import type { ImportedTransaction } from '$lib/server/import/types';
import { buildBackupExport } from './export';
import { backupExportSchema } from './schema';

/**
 * #1479 (contradiction pass): the app's OWN export must restore. A bucket created before #1451 was
 * stamped exponent 2 whatever its code (migration 20260821120000), and `persist.ts` keeps writing
 * into it at 2 (`toBucketExponent`), so a yen account at 2 decimals is a pair the app stores and
 * still writes today. A restore that held every pair to the ISO table refused that member's file.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const createdUserIds: string[] = [];

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
});

describe('#1479 a legacy yen bucket at exponent 2', () => {
	it("restores from the member's own export", async () => {
		expect.assertions(3);

		const user = await prisma.user.create({
			data: { email: `legacy-jpy-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
		});
		createdUserIds.push(user.id);
		const name = 'Compte yens';
		const account = await prisma.account.create({
			data: {
				userId: user.id,
				name,
				nameKey: computeNameKey(name),
				source: 'csv',
				currency: 'JPY',
				exponent: 2
			}
		});
		const importBatchId = await createImportBatch({
			userId: user.id,
			accountId: account.id,
			source: 'csv',
			fileName: 'yen.csv',
			profile: 'maison',
			rowCount: 1,
			invalidRows: 0,
			period: { from: null, to: null }
		});
		const ramen: ImportedTransaction = {
			id: 'r1',
			date: '2026-06-03',
			label: 'RAMEN',
			amountCents: 1200,
			category: 'Alimentation',
			source: 'csv',
			exponent: 0,
			metadata: { type: 'expense', reference: '', notes: '' }
		};
		await persistImportedTransactions({
			userId: user.id,
			accountId: account.id,
			importBatchId,
			source: 'csv',
			transactions: [ramen]
		});

		const file = await buildBackupExport(user.id);

		expect(file.accounts[0]).toMatchObject({ currency: 'JPY', exponent: 2 });
		expect(file.transactions[0]).toMatchObject({ currency: 'JPY', exponent: 2 });
		expect(backupExportSchema.safeParse(file).success).toBe(true);
	});
});
