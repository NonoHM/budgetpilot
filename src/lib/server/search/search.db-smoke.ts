import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { searchableNames, searchTransactions, SEARCH_TRANSACTION_LIMIT } from './search';

const at = (params: Record<string, string>) =>
	new URL(`http://localhost/search/transactions?${new URLSearchParams(params)}`);

/** What the general search may find: this member's own names and rows, and nobody else's. */

async function member(name: string) {
	const stamp = `search-${name}-${Date.now()}`;
	const user = await prisma.user.create({
		data: { email: `${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const categoryName = `Épicerie ${name}`;
	const category = await prisma.category.create({
		data: { userId: user.id, name: categoryName, nameKey: computeNameKey(categoryName) }
	});
	const account = await prisma.account.create({
		data: { userId: user.id, name: `Compte ${name}`, source: 'csv', currency: 'EUR', exponent: 2 }
	});
	await prisma.tag.create({
		data: {
			userId: user.id,
			name: `Voyage ${name}`,
			nameKey: computeNameKey(`Voyage ${name}`),
			colorToken: 'clay'
		}
	});
	const row = (label: string, day: number, type: 'expense' | 'income' = 'expense') =>
		prisma.transaction.create({
			data: {
				userId: user.id,
				accountId: account.id,
				categoryId: category.id,
				date: new Date(Date.UTC(2026, 6, day)),
				label,
				amountCents: 1250,
				currency: 'EUR',
				exponent: 2,
				type,
				source: 'csv'
			}
		});
	return { id: user.id, row, categoryName, accountId: account.id };
}

let mine: Awaited<ReturnType<typeof member>>;
let theirs: typeof mine;

beforeAll(async () => {
	mine = await member('mine');
	for (let day = 1; day <= SEARCH_TRANSACTION_LIMIT + 1; day += 1) {
		await mine.row(`CAFÉ DU PORT ${day}`, day);
	}
	await mine.row('Remboursement', 20, 'income');
	theirs = await member('theirs');
	await theirs.row('CAFÉ DU PORT 99', 28);
});

describe('searchableNames', () => {
	it("holds this member's categories, accounts and tags, and nobody else's", async () => {
		const { categories, accounts, tags } = await searchableNames(mine.id);
		expect(categories.map(({ name }) => name)).toEqual(['Épicerie mine']);
		expect(accounts.map(({ name }) => name)).toEqual(['Compte mine']);
		expect(tags.map(({ name }) => name)).toEqual(['Voyage mine']);
	});
});

describe('searchTransactions', () => {
	it('finds the latest rows of this member, accents and case aside, and says there are more', async () => {
		const found = await searchTransactions(mine.id, at({ q: 'cafe du port' }));
		expect(found.rows.map(({ label }) => label)).toEqual([
			'CAFÉ DU PORT 4',
			'CAFÉ DU PORT 3',
			'CAFÉ DU PORT 2'
		]);
		expect(found.more).toBe(true);
	});

	it('does not say there are more when every match is shown', async () => {
		const found = await searchTransactions(mine.id, at({ q: 'du port 1' }));
		expect([found.rows.length, found.more]).toEqual([1, false]);
	});

	it('signs an amount by its type, as an imported expense is stored positive', async () => {
		const [expense] = (await searchTransactions(mine.id, at({ q: 'port 1' }))).rows;
		const [income] = (await searchTransactions(mine.id, at({ q: 'remb' }))).rows;
		expect([expense.amountMinor, income.amountMinor]).toEqual([-1250, 1250]);
		expect([expense.category, expense.currency, expense.exponent]).toEqual([
			'Épicerie mine',
			'EUR',
			2
		]);
	});

	it.each(['', ' ', 'c', ' é '])('reads nothing for %j, too short to mean something', async (q) => {
		expect(await searchTransactions(mine.id, at({ q }))).toEqual({ rows: [], more: false });
	});

	describe('with the filters a phrase names', () => {
		const labels = async (params: Record<string, string>, id = mine.id) =>
			(await searchTransactions(id, at(params))).rows.map(({ label }) => label);

		it('lists the latest rows they keep, with a text or without', async () => {
			const july = { from: '2026-07-01', to: '2026-07-03' };
			expect(await labels(july)).toEqual(['CAFÉ DU PORT 3', 'CAFÉ DU PORT 2', 'CAFÉ DU PORT 1']);
			expect(await labels({ ...july, q: 'port 2' })).toEqual(['CAFÉ DU PORT 2']);
			expect(await labels({ category: mine.categoryName, type: 'income' })).toEqual([
				'Remboursement'
			]);
		});

		it("finds nothing by another member's account, nor without a filter", async () => {
			expect(await labels({ account: mine.accountId })).toHaveLength(SEARCH_TRANSACTION_LIMIT);
			expect(await labels({ account: mine.accountId }, theirs.id)).toEqual([]);
			expect(await labels({})).toEqual([]);
		});

		it('takes a text of one letter beside a filter, and never a regular expression', async () => {
			const day = { from: '2026-07-01', to: '2026-07-01' };
			expect(await labels({ ...day, q: 'c' })).toEqual(['CAFÉ DU PORT 1']);
			expect(await labels({ ...day, q: 'caf.', qMode: 'regex' })).toEqual([]);
		});

		it("finds nothing by another member's tag, row or import", async () => {
			const row = await prisma.transaction.findFirstOrThrow({ where: { userId: mine.id } });
			const tag = await prisma.tag.create({
				data: {
					userId: mine.id,
					name: 'Voyage',
					nameKey: computeNameKey('Voyage'),
					colorToken: 'clay',
					transactions: { create: { transactionId: row.id } }
				}
			});
			const batch = await prisma.importBatch.create({
				data: { userId: mine.id, rowCount: 1, transactions: { connect: { id: row.id } } }
			});
			for (const [name, id] of Object.entries({
				tag: tag.id,
				ids: row.id,
				importBatch: batch.id
			})) {
				const params = { [name]: id, type: row.type! };
				expect(await labels(params)).toEqual([row.label]);
				expect(await labels(params, theirs.id)).toEqual([]);
			}
		});
	});

	it('finds nothing for a word no label holds', async () => {
		expect(await searchTransactions(mine.id, at({ q: 'nothing holds this' }))).toEqual({
			rows: [],
			more: false
		});
	});

	it('reads nothing more once the reader has gone', async () => {
		// The reader leaves while the matches are counted: the answer is empty, though there is one.
		const reader = new AbortController();
		const answer = searchTransactions(mine.id, at({ q: 'cafe du port' }), reader.signal);
		reader.abort();
		expect(await answer).toEqual({ rows: [], more: false });
		expect((await searchTransactions(mine.id, at({ q: 'cafe du port' }))).rows).not.toEqual([]);
	});
});
