import { env } from '$env/dynamic/private';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { resolveImportBucketAccount } from '$lib/server/import/persist';
import { writeImport } from '$lib/server/import/writeImport';
import type { ImportedTransaction } from '$lib/server/import/types';
import { load as importsLoad } from './+page.server';
import { load as importLoad } from '../import/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * D3, contradiction pass item 1: the imported count a screen shows is the rows FILED under the batch,
 * never the stored `ImportBatch.importedRows` counter.
 *
 * The counter can disagree with its own ledger and nothing on the write path can fully prevent it:
 * a lost connection fails the count write together with the row that died (`persist.ts`, the
 * `landedRows: null` branch), every batch damaged before D3 keeps the default 0, and a restore
 * copies the counter as it was exported (`backup/import.ts`). So the damaged state is built here
 * directly, a counter at 0 over two filed rows, which is exactly what each of those paths leaves.
 *
 * Against a real engine because the figure is decided by the database: `_count` is a relation
 * aggregate, and a fake would decide it.
 */

let userId = '';

beforeAll(async () => {
	userId = (
		await prisma.user.create({
			data: { email: `d3-count-${Date.now()}@example.test`, passwordHash: 'x', role: 'USER' }
		})
	).id;
});

function row(id: string, label: string): ImportedTransaction {
	return {
		id,
		date: '2026-08-01',
		label,
		amountCents: -1000,
		category: 'Alimentation',
		source: 'csv',
		exponent: 2,
		metadata: { type: 'expense', reference: '', notes: '' }
	};
}

/** A batch holding two rows whose stored counter says 0: what a lost connection or a restore leaves. */
async function damagedBatch(columnMappingId: string | null = null): Promise<string> {
	const bucket = await resolveImportBucketAccount({
		userId,
		name: `d3-count-${Date.now()}-${Math.random()}`,
		source: 'csv'
	});
	const fileName = `damaged-${Date.now()}-${Math.random()}.csv`;
	const written = await writeImport({
		batch: {
			userId,
			accountId: bucket.accountId,
			source: 'csv',
			fileName,
			profile: 'generic',
			rowCount: 2,
			invalidRows: 0,
			period: { from: '2026-08-01', to: '2026-08-01' },
			columnMappingId
		},
		transactions: [
			row(`${fileName}-1`, `COMPTE FICTIF A ${fileName}`),
			row(`${fileName}-2`, `COMPTE FICTIF B ${fileName}`)
		],
		parseDuplicateRows: 0
	});
	if (!written.ok) throw new Error('fixture write failed');
	await prisma.importBatch.update({ where: { id: written.batchId }, data: { importedRows: 0 } });
	return written.batchId;
}

// writeImport writes a line naming the member (#1087), so the pseudonym needs the secret; the
// db-smoke $env is an empty stub on purpose (vitest.db.env-stub.ts), so the fixture is explicit.
env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);

describe('the imported count a screen shows is the rows filed under the batch', () => {
	it('/imports shows 2 for a batch whose stored counter says 0 over 2 filed rows', async () => {
		expect.assertions(2);
		const batchId = await damagedBatch();

		const data = (await importsLoad(
			requestEvent({
				locals: { user: { id: userId, email: 'x@example.test', role: 'USER' } },
				url: new URL('http://localhost/imports')
			})
		)) as { batches: Array<{ id: string; importedRows: number }> };
		const shown = data.batches.find((batch) => batch.id === batchId);

		// CALIBRATION: the damage is real, the counter does say 0.
		expect(
			(await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } })).importedRows
		).toBe(0);
		expect(shown?.importedRows).toBe(2);
	});

	// #1879: two imports of the same money, and a third between them that has none of it.
	it('/imports follows its address: the size, the search, and the imports of the warning alone', async () => {
		const [a, , b] = [await damagedBatch(), await damagedBatch(), await damagedBatch()];
		await prisma.importBatch.deleteMany({ where: { userId, id: { notIn: [a, b] } } });
		const lone = await prisma.importBatch.create({
			data: { userId, fileName: 'lonely.csv', rowCount: 0 }
		});
		const at = async (query: string) =>
			(await importsLoad(
				requestEvent({
					locals: { user: { id: userId, email: 'x@example.test', role: 'USER' } },
					url: new URL(`http://localhost/imports${query}`),
					cookies: { get: (name: string) => (name === 'bp-rows' ? '50' : undefined) }
				})
			)) as { batches: { id: string }[]; size: number; repeated: boolean };
		const ids = ({ batches }: { batches: { id: string }[] }) => batches.map(({ id }) => id).sort();

		expect(ids(await at(''))).toEqual([a, b, lone.id].sort());
		expect((await at('')).size).toBe(50);
		expect(ids(await at('?q=lonely'))).toEqual([lone.id]);
		expect(ids(await at('?repeated=1'))).toEqual([a, b].sort());

		// One of the two deleted: nothing is repeated any more, so the whole list is back.
		await prisma.importBatch.delete({ where: { id: b } });
		expect(await at('?repeated=1')).toMatchObject({ repeated: false });
		expect(ids(await at('?repeated=1'))).toEqual([a, lone.id].sort());
	});

	it('the correction confirmation names 2 rows for the same damaged batch', async () => {
		expect.assertions(1);
		const mapping = await prisma.columnMapping.create({
			data: { userId, fingerprint: `d3-count-${Date.now()}`, columnCount: 3 }
		});
		const batchId = await damagedBatch(mapping.id);

		const data = (await importLoad(
			requestEvent({
				locals: { user: { id: userId, email: 'x@example.test', role: 'USER' } },
				url: new URL(`http://localhost/import?correct=${mapping.id}&batch=${batchId}`)
			})
		)) as { correction: { batchId: string | null; replacedRows: number } | null };

		expect(data.correction?.replacedRows).toBe(2);
	});
});
