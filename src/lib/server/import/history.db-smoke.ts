import { beforeAll, describe, expect, it } from 'vitest';
import type { ImportSort } from '$lib/domain/importSort';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { importsPage } from './history';

/**
 * The imports history on a real engine (#1879): the order, the page and the counts are the
 * database's, and « statement-9 » before « statement-10 » is nobody's default.
 */
let userId = '';
const NEWEST: ImportSort = { key: 'date', dir: 'desc' };
const ask = (changes: Partial<Parameters<typeof importsPage>[1]> = {}) =>
	importsPage(userId, { search: '', page: null, perPage: 25, sort: NEWEST, ...changes });
const files = ({ rows }: Awaited<ReturnType<typeof ask>>) => rows.map(({ fileName }) => fileName);

async function member(name: string): Promise<string> {
	const email = `history-${name}-${Date.now()}@example.test`;
	return (await prisma.user.create({ data: { email, passwordHash: 'x', role: 'USER' } })).id;
}

beforeAll(async () => {
	userId = await member('a');
	const other = await member('b');
	const account = await prisma.account.create({
		data: {
			userId,
			name: 'Épargne commune',
			source: 'csv',
			currency: 'EUR',
			exponent: 2
		}
	});
	const batch = (owner: string, n: number, more: object = {}) => ({
		id: `history-${owner.slice(-8)}-${n}`,
		userId: owner,
		fileName: `statement-${n}.csv`,
		rowCount: n,
		createdAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
		...more
	});
	await prisma.importBatch.createMany({
		data: [
			...Array.from({ length: 59 }, (_, n) =>
				batch(userId, n + 1, n === 3 ? { accountId: account.id } : {})
			),
			batch(userId, 60, { fileName: null }),
			batch(other, 1)
		]
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Food', nameKey: computeNameKey('Food') }
	});
	await prisma.transaction.createMany({
		data: [1, 2, 3].map((n) => ({
			userId,
			accountId: account.id,
			categoryId: category.id,
			importBatchId: `history-${userId.slice(-8)}-59`,
			date: new Date('2026-01-01'),
			label: `row ${n}`,
			amountCents: 100n,
			currency: 'EUR',
			exponent: 2,
			type: 'expense',
			source: 'csv'
		}))
	});
});

describe('importsPage', () => {
	it('reaches past the fiftieth import, newest first, and counts this member alone', async () => {
		expect.assertions(3);
		const first = await ask();
		expect(first.paging).toMatchObject({ total: 60, totalPages: 3 });
		expect(files(first).slice(0, 3)).toEqual([null, 'statement-59.csv', 'statement-58.csv']);
		expect(files(await ask({ page: '3' })).at(-1)).toBe('statement-1.csv');
	});

	it('reads the other way round', async () => {
		expect.assertions(1);
		const oldest = await ask({ sort: { key: 'date', dir: 'asc' } });
		expect(files(oldest).slice(0, 2)).toEqual(['statement-1.csv', 'statement-2.csv']);
	});

	it('orders files as a person would, across pages, the unnamed one by the name it shows', async () => {
		expect.assertions(3);
		const sort: ImportSort = { key: 'file', dir: 'asc' };
		expect(files(await ask({ sort })).slice(9, 12)).toEqual([
			'statement-9.csv',
			'statement-10.csv',
			'statement-11.csv'
		]);
		expect(files(await ask({ sort }))[0]).toBeNull();
		expect(files(await ask({ sort: { key: 'file', dir: 'desc' }, page: '1' }))[0]).toBe(
			'statement-59.csv'
		);
	});

	it('finds an import by its file or its account, accents or not', async () => {
		expect.assertions(2);
		expect(files(await ask({ search: 'statement-42' }))).toEqual(['statement-42.csv']);
		expect(files(await ask({ search: 'epargne' }))).toEqual(['statement-4.csv']);
	});

	it('shows the imports it is told to, and those alone, by date and by file', async () => {
		const [newest] = (await ask()).rows;
		const oldest = (await ask({ sort: { key: 'date', dir: 'asc' } })).rows[0];
		const only = [oldest.id, newest.id];
		expect((await ask({ only })).rows.map(({ id }) => id)).toEqual([newest.id, oldest.id]);
		const byFile = await ask({ only, sort: { key: 'file', dir: 'asc' } });
		expect(byFile.paging.total).toBe(2);
		expect((await ask({ only: [] })).paging.total).toBe(0);
	});

	it('counts the rows held by each import now', async () => {
		expect.assertions(1);
		const { rows } = await ask();
		expect(rows.slice(0, 3).map(({ _count }) => _count.transactions)).toEqual([0, 3, 0]);
	});
});
