import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { createManualTransaction } from '$lib/server/budget/dashboard';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { replaceSplits } from '$lib/server/transactions/splits';
import { requestEvent } from '$lib/testing/requestEvent';
import { GET as exportCsv } from '../transactions/export/+server';
import { actions } from './+page.server';

/**
 * #1183: a transaction added by hand carries no deduplication key, so re-importing an export wrote
 * it a second time and doubled the month's spending. Driven through the real export and import
 * routes, because the marker is written by one and read by the other.
 *
 * Measured on main (f7a55d4) with the issue's own steps: 9 rows, then 10, the copy in the CSV
 * account, and no warning.
 */

const STATEMENT = [
	'date,label,amount',
	'2026-06-01,Boulangerie Mercier,-4.20',
	'2026-06-02,Metro,-2.15',
	'2026-06-03,Virement salaire,1850.00'
].join('\n');

/** The oldest export format, the only one that can carry two identical lines (#322). */
const V1_HEADER = 'date;libelle;categorie;montant;type;nature;source_bancaire';
const v1Line = (source: string) =>
	`2026-06-10;Marche;Alimentation;'-12.50;expense;spending;${source}`;

const MARCHE = {
	date: '2026-06-10',
	label: 'Marche',
	amount: '-12.50',
	category: 'Alimentation'
} as const;

let sequence = 0;

async function freshUser(): Promise<string> {
	sequence += 1;
	const user = await prisma.user.create({
		data: {
			email: `manual-reimport-${Date.now()}-${sequence}@example.test`,
			passwordHash: 'x',
			role: 'USER'
		}
	});
	return user.id;
}

async function importText(userId: string, text: string, name = 'export.csv') {
	const body = new FormData();
	body.set('csvFile', new File([text], name, { type: 'text/csv' }));
	return (await actions.default!(
		requestEvent({
			locals: { user: { id: userId } },
			request: new Request('http://localhost/import', { method: 'POST', body }),
			getClientAddress: () => `client-${userId}`
		})
	)) as { status?: number; data?: Record<string, unknown> };
}

async function exportText(userId: string): Promise<string> {
	const response = await exportCsv(
		requestEvent({
			locals: { user: { id: userId } },
			url: new URL('http://localhost/transactions/export')
		}) as never
	);
	return response.text();
}

const rowsOf = (userId: string) => prisma.transaction.count({ where: { userId } });

/** The batch the last import wrote, in the figures its summary and `/imports` show. */
async function lastBatch(userId: string) {
	return prisma.importBatch.findFirstOrThrow({
		where: { userId },
		orderBy: { createdAt: 'desc' },
		select: { importedRows: true, duplicateRows: true }
	});
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'b2'.repeat(32);
});

describe('re-importing an export that holds a transaction added by hand', () => {
	it('adds nothing, and counts the manual row with the duplicates', async () => {
		expect.assertions(4);
		const userId = await freshUser();
		await createManualTransaction(userId, MARCHE);
		await importText(userId, STATEMENT, 'releve.csv');
		expect(await rowsOf(userId)).toBe(4);

		const exported = await exportText(userId);
		await importText(userId, exported);
		expect(await rowsOf(userId)).toBe(4);
		expect(await lastBatch(userId)).toMatchObject({ importedRows: 0, duplicateRows: 4 });

		await importText(userId, exported);
		expect(await rowsOf(userId)).toBe(4);
	});

	it.each([
		['a leading minus the export guards', '-Marche'],
		['an inner minus the export guards', 'Loyer, -10% remise'],
		['a tab before a minus', 'Loyer\t-10'],
		['mis-encoded accents the import repairs', 'CafÃ©'],
		['inner spaces the import collapses', 'Marche   du  samedi'],
		['a separator the export quotes', 'Marche; "bio"']
	])('recognises a label with %s', async (_case, label) => {
		expect.assertions(1);
		const userId = await freshUser();
		await createManualTransaction(userId, { ...MARCHE, label });
		await importText(userId, await exportText(userId));
		expect(await rowsOf(userId)).toBe(1);
	});

	it('recognises a split one by its total', async () => {
		expect.assertions(3);
		const userId = await freshUser();
		await createManualTransaction(userId, MARCHE);
		const row = await prisma.transaction.findFirstOrThrow({ where: { userId } });
		const other = await resolveCategoryByName(userId, 'Loisirs');
		const split = await replaceSplits(userId, row.id, [
			{ categoryId: row.categoryId, amountCents: -1000 },
			{ categoryId: other.id, amountCents: -250 }
		]);
		expect(split.ok).toBe(true);

		const exported = await exportText(userId);
		expect(exported.split('\r\n')).toHaveLength(3);
		await importText(userId, exported);
		expect(await rowsOf(userId)).toBe(1);
	});

	it('recognises a statement adjustment, and does not take a manual row for one', async () => {
		expect.assertions(2);
		const userId = await freshUser();
		await createManualTransaction(userId, MARCHE);
		await prisma.transaction.updateMany({ where: { userId }, data: { source: 'adjustment' } });
		await importText(userId, await exportText(userId));
		expect(await rowsOf(userId)).toBe(1);

		await importText(userId, [V1_HEADER, v1Line('manual')].join('\n'));
		expect(await rowsOf(userId)).toBe(2);
	});

	it('compares amounts by value when the stored row has another scale', async () => {
		expect.assertions(1);
		const userId = await freshUser();
		await createManualTransaction(userId, MARCHE);
		await prisma.transaction.updateMany({
			where: { userId },
			data: { amountCents: -12500, exponent: 3 }
		});
		await importText(userId, [V1_HEADER, v1Line('manual')].join('\n'));
		expect(await rowsOf(userId)).toBe(1);
	});

	it('writes the manual row on an instance that does not hold it, once', async () => {
		expect.assertions(3);
		const origin = await freshUser();
		await createManualTransaction(origin, MARCHE);
		const exported = await exportText(origin);

		// The other member's row is not this one's: a lookup without `userId` would skip it here.
		const target = await freshUser();
		await importText(target, exported);
		expect(await rowsOf(target)).toBe(1);
		await importText(target, exported);
		expect(await rowsOf(target)).toBe(1);
		expect(await rowsOf(origin)).toBe(1);
	});

	it('recognises one line per stored row, so a deleted twin comes back once', async () => {
		expect.assertions(2);
		const userId = await freshUser();
		await createManualTransaction(userId, MARCHE);
		const twins = [V1_HEADER, v1Line('manual'), v1Line('manual')].join('\n');

		await importText(userId, twins);
		expect(await rowsOf(userId)).toBe(2);
		await importText(userId, twins);
		expect(await rowsOf(userId)).toBe(2);
	});

	it('numbers the lines left without the recognised ones, whatever their order', async () => {
		expect.assertions(2);
		const userId = await freshUser();
		await importText(userId, [V1_HEADER, v1Line('csv')].join('\n'));
		await createManualTransaction(userId, MARCHE);

		// The manual line first: numbered with it, the bank line would take the second ordinal and
		// be written again.
		await importText(userId, [V1_HEADER, v1Line('manual'), v1Line('csv')].join('\n'));
		expect(await rowsOf(userId)).toBe(2);
		expect(await lastBatch(userId)).toMatchObject({ importedRows: 0, duplicateRows: 2 });
	});

	it('brings a deleted manual row back beside a bank row with the same content', async () => {
		expect.assertions(2);
		const userId = await freshUser();
		await importText(userId, [V1_HEADER, v1Line('csv')].join('\n'));
		const both = [V1_HEADER, v1Line('manual'), v1Line('csv')].join('\n');

		await importText(userId, both);
		expect(await rowsOf(userId)).toBe(2);
		await importText(userId, both);
		expect(await rowsOf(userId)).toBe(2);
	});

	it('still writes a bank line that matches a manual row', async () => {
		expect.assertions(1);
		const userId = await freshUser();
		await createManualTransaction(userId, MARCHE);
		// Beside a manual line that matches nothing, so the file does go through the comparison.
		const other = v1Line('manual').replace('Marche', 'Kiosque');
		await importText(userId, [V1_HEADER, v1Line('csv'), other].join('\n'));
		expect(await rowsOf(userId)).toBe(3);
	});

	it.each([
		['date', { date: '2026-06-11' }],
		['amount', { amount: '-12.51' }],
		['label', { label: 'Marche bio' }],
		['direction', { amount: '12.50' }]
	])('writes a manual line whose %s differs from the stored row', async (_field, change) => {
		expect.assertions(1);
		const userId = await freshUser();
		await createManualTransaction(userId, { ...MARCHE, ...change });
		// A second line two days later, so the changed date is inside the period the file covers.
		const later = v1Line('manual').replace('2026-06-10;Marche', '2026-06-12;Kiosque');
		await importText(userId, [V1_HEADER, v1Line('manual'), later].join('\n'));
		expect(await rowsOf(userId)).toBe(3);
	});

	it('does not take a manual row held in another currency for the line', async () => {
		expect.assertions(1);
		const userId = await freshUser();
		await createManualTransaction(userId, MARCHE);
		await prisma.transaction.updateMany({ where: { userId }, data: { currency: 'USD' } });
		await importText(userId, [V1_HEADER, v1Line('manual')].join('\n'));
		expect(await rowsOf(userId)).toBe(2);
	});

	it('compares the statement without the manual row, so the repeat warning still fires', async () => {
		expect.assertions(2);
		const userId = await freshUser();
		await importText(userId, STATEMENT, 'releve.csv');
		await createManualTransaction(userId, MARCHE);
		// Every bank label reworded: no key matches, which is what the warning exists for.
		const reworded = (await exportText(userId)).replace(/;(Boulangerie|Metro|Virement)/g, ';X $1');

		const outcome = await importText(userId, reworded);
		expect(outcome.status).toBe(409);
		expect(await rowsOf(userId)).toBe(4);
	});

	it('still warns when an earlier import stored a copy of the manual row', async () => {
		expect.assertions(1);
		const userId = await freshUser();
		await importText(userId, `${STATEMENT}\n2026-06-10,Marche copie,-12.50`, 'releve.csv');
		await createManualTransaction(userId, MARCHE);
		// The four rows as an earlier version stored them, all worded otherwise.
		const reworded = [
			V1_HEADER,
			"2026-06-01;X Boulangerie;Divers;'-4.20;expense;spending;csv",
			"2026-06-02;X Metro;Divers;'-2.15;expense;spending;csv",
			'2026-06-03;X Virement;Divers;1850.00;income;income;csv',
			v1Line('manual')
		].join('\n');
		expect((await importText(userId, reworded)).status).toBe(409);
	});

	it('does not warn over a period only the recognised row reaches', async () => {
		expect.assertions(2);
		const userId = await freshUser();
		await importText(userId, 'date,label,amount\n2026-06-10,Loyer juin,-800.00', 'juin.csv');
		await createManualTransaction(userId, MARCHE);
		const july = "2026-07-10;Loyer juillet;Logement;'-800.00;expense;spending;csv";
		const outcome = await importText(userId, [V1_HEADER, v1Line('manual'), july].join('\n'));
		expect(outcome.status).toBeUndefined();
		expect(await rowsOf(userId)).toBe(3);
	});
});
