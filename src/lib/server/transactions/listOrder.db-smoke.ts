import { beforeAll, describe, expect, it } from 'vitest';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { load } from '../../../routes/transactions/+page.server';

/**
 * The order and the page size of /transactions, on a real engine: both read branches (the plain list
 * and a regular expression, matched in memory) must give the same rows in the same order (#1879).
 */
if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

let userId: string;
let otherId: string;
let pileId: string;

/** Label, day, stored amount, type. An imported expense is stored POSITIVE, one typed by hand negative. */
const ROWS = [
	['rent', '2026-03-01', 90_000, 'expense'],
	['bread', '2026-03-02', -350, 'expense'],
	['salary', '2026-03-03', 250_000, 'income'],
	['shoes', '2026-03-04', -8_000, 'expense'],
	['refund', '2026-03-05', 1_200, 'income'],
	// Written before the older one, so that its id alone would not put it first.
	['tie new', '2026-03-07', -500, 'expense'],
	['tie old', '2026-03-06', 500, 'expense']
] as const;

async function member(name: string) {
	const user = await prisma.user.create({
		data: {
			email: `order-${name}-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'none'
		},
		select: { id: true }
	});
	const account = await prisma.account.create({
		data: { ...DEFAULT_DENOMINATION, userId: user.id, name: 'Order' },
		select: { id: true }
	});
	const [food, home] = await Promise.all(
		['Food', 'Home'].map((category) =>
			prisma.category.create({
				data: { userId: user.id, name: category, nameKey: computeNameKey(category) },
				select: { id: true }
			})
		)
	);
	return { userId: user.id, accountId: account.id, food: food.id, home: home.id };
}

beforeAll(async () => {
	const one = await member('one');
	userId = one.userId;
	await prisma.transaction.createMany({
		data: ROWS.map(([label, day, amountCents, type]) => ({
			...DEFAULT_DENOMINATION,
			userId,
			accountId: one.accountId,
			categoryId: one.home,
			date: new Date(`${day}T00:00:00.000Z`),
			label: `order ${label}`,
			amountCents,
			type,
			source: 'csv'
		}))
	});
	const pile = await member('pile');
	pileId = pile.userId;
	const unclassified = await prisma.category.create({
		data: {
			userId: pileId,
			name: UNCLASSIFIED_CATEGORY,
			nameKey: computeNameKey(UNCLASSIFIED_CATEGORY)
		},
		select: { id: true }
	});
	await prisma.transaction.createMany({
		data: Array.from({ length: 30 }, (_, n) => ({
			...DEFAULT_DENOMINATION,
			userId: pileId,
			accountId: pile.accountId,
			categoryId: unclassified.id,
			date: new Date(Date.UTC(2026, 0, n + 1)),
			label: `pile ${n}`,
			amountCents: 9_000 - n,
			type: 'expense',
			source: 'csv'
		}))
	});
	const two = await member('two');
	otherId = two.userId;
	const row = (label: string, day: string, amountCents: number, currency = 'EUR') => ({
		userId: otherId,
		accountId: two.accountId,
		categoryId: two.food,
		date: new Date(`${day}T00:00:00.000Z`),
		label: `order ${label}`,
		amountCents,
		currency,
		exponent: 2,
		type: 'expense',
		source: 'csv'
	});
	await prisma.transaction.createMany({
		data: [
			row('ten euros', '2026-03-01', 1_000),
			row('thirty dollars', '2026-03-02', 3_000, 'USD'),
			row('no rate', '2026-03-03', 900_000, 'CHF'),
			row('twenty euros', '2026-03-04', 2_000)
		]
	});
	// One euro is two dollars: thirty dollars stand between ten and twenty euros.
	await prisma.memberRate.create({
		data: {
			userId: otherId,
			currency: 'USD',
			date: new Date('2026-03-02T00:00:00.000Z'),
			rate: '2'
		}
	});
	// 50.00 in all, of which 4.00 is Food: under the Food filter the row shows, and sorts as, 4.00.
	await prisma.transaction.create({
		data: {
			...row('split', '2026-03-05', 5_000),
			categoryId: two.home,
			splits: {
				create: [
					{ position: 0, amountCents: 4_600, categoryId: two.home },
					{ position: 1, amountCents: 400, categoryId: two.food }
				]
			}
		}
	});
	// 24.00 dollars of Food, so 12.00 euros: below thirty dollars, above ten euros.
	await prisma.transaction.create({
		data: {
			...row('split dollars', '2026-03-02', 9_000, 'USD'),
			categoryId: two.home,
			splits: {
				create: [
					{ position: 0, amountCents: 6_600, categoryId: two.home },
					{ position: 1, amountCents: 2_400, categoryId: two.food }
				]
			}
		}
	});
}, 60_000);

interface Loaded {
	transactions: Array<{ label: string }>;
	pagination: { page: number; pageSize: number; totalPages: number };
	filters: { sort: string };
}

async function open(query: string, { as = userId, rows }: { as?: string; rows?: string } = {}) {
	const data = (await load(
		requestEvent({
			locals: { user: { id: as, email: 'order@budgetpilot.invalid', role: 'USER' } },
			url: new URL(`http://localhost/transactions?${query}`),
			cookies: { get: (name: string) => (name === 'bp-rows' ? rows : undefined) }
		})
	)) as unknown as Loaded;
	return { ...data, labels: data.transactions.map((tx) => tx.label.replace('order ', '')) };
}

const NEWEST = ['tie new', 'tie old', 'refund', 'shoes', 'salary', 'bread', 'rent'];
const SPENT = ['rent', 'shoes', 'tie new', 'tie old', 'bread', 'refund', 'salary'];

it.each(['', '&qMode=regex'])('lists nothing for a word no label holds (%s)', async (mode) => {
	const { labels, pagination } = await open(`page=1&q=nothing-holds-this${mode}`);
	expect([labels, pagination.totalPages]).toEqual([[], 1]);
});

describe.each([
	['the list', ''],
	['a search', '&q=order'],
	['a regular expression', '&q=order&qMode=regex']
])('the order of %s', (_name, search) => {
	it('is the newest first at rest, and for an order it does not know', async () => {
		expect((await open(`page=1${search}`)).labels).toEqual(NEWEST);
		expect((await open(`sort=label:asc${search}`)).labels).toEqual(NEWEST);
	});

	it('turns to the oldest first', async () => {
		expect((await open(`sort=date:asc${search}`)).labels).toEqual([...NEWEST].reverse());
	});

	it('puts the largest expense first by the amount shown, whatever sign is stored', async () => {
		expect((await open(`sort=amount:asc${search}`)).labels).toEqual(SPENT);
	});

	it('puts the largest income first the other way, equal amounts still newest first', async () => {
		expect((await open(`sort=amount:desc${search}`)).labels).toEqual([
			'salary',
			'refund',
			'bread',
			'tie new',
			'tie old',
			'shoes',
			'rent'
		]);
	});

	it('compares currencies in the totals currency, and ends with rows that have no rate', async () => {
		const labels = async (dir: string) =>
			(await open(`sort=amount:${dir}${search}`, { as: otherId })).labels;
		expect(await labels('asc')).toEqual([
			'split',
			'split dollars',
			'twenty euros',
			'thirty dollars',
			'ten euros',
			'no rate'
		]);
		expect((await labels('desc')).at(-1)).toBe('no rate');
	});

	it('sorts a split row by the part the category filter shows', async () => {
		const { labels } = await open(`sort=amount:asc&category=Food${search}`, { as: otherId });
		expect(labels).toEqual([
			'twenty euros',
			'thirty dollars',
			'split dollars',
			'ten euros',
			'split',
			'no rate'
		]);
	});
});

describe('rows per page', () => {
	beforeAll(async () => {
		const three = await prisma.account.findFirstOrThrow({
			where: { userId },
			select: { id: true }
		});
		const category = await prisma.category.findFirstOrThrow({
			where: { userId },
			select: { id: true }
		});
		await prisma.transaction.createMany({
			data: Array.from({ length: 60 }, (_, n) => ({
				...DEFAULT_DENOMINATION,
				userId,
				accountId: three.id,
				categoryId: category.id,
				date: new Date('2026-02-01T00:00:00.000Z'),
				label: `many ${n}`,
				amountCents: 700,
				type: 'expense',
				source: 'csv'
			}))
		});
	});

	it.each([
		[undefined, 25, 3],
		['50', 50, 2],
		['100', 100, 1],
		['5000', 25, 3]
	])('holds what the browser keeps (%s)', async (rows, size, pages) => {
		const { labels, pagination } = await open('page=1', { rows });
		expect([labels.length, pagination.pageSize, pagination.totalPages]).toEqual([
			Math.min(size, 67),
			size,
			pages
		]);
	});

	it('shows each row once across the pages of a sort by amount, ties included', async () => {
		const pages = await Promise.all([1, 2, 3].map((page) => open(`sort=amount:asc&page=${page}`)));
		const seen = pages.flatMap((page) => page.labels);
		expect([seen.length, new Set(seen).size]).toEqual([67, 67]);
	});

	it.each(['', '&q=pile', '&q=pile&qMode=regex'])(
		'leaves the pile at 25 rows, newest first (%s)',
		async (search) => {
			const query = `type=classify&sort=amount:asc${search}`;
			const { labels, pagination, filters } = await open(query, { as: pileId, rows: '100' });
			expect([pagination.pageSize, pagination.totalPages]).toEqual([25, 2]);
			// The later the row, the smaller its amount: a sort by amount would open with « pile 0 ».
			expect(labels).toEqual(Array.from({ length: 25 }, (_, n) => `pile ${29 - n}`));
			// The order comes back once the member leaves the pile.
			expect(filters.sort).toBe('amount:asc');
		}
	);
});

describe('a sort by amount deep in a long list', () => {
	let deepId: string;

	beforeAll(async () => {
		const deep = await member('deep');
		deepId = deep.userId;
		// Every pile holds rows, with ties inside a pile and across two of them, and so does every kind of
		// row that is worked out: another currency with a rate or without one, a type nothing knows.
		await prisma.transaction.createMany({
			data: Array.from({ length: 1_300 }, (_, n) => ({
				userId: deepId,
				accountId: deep.accountId,
				categoryId: deep.food,
				date: new Date(Date.UTC(2026, 0, 1 + (n % 90))),
				label: `order ${n}`,
				amountCents: (n % 3 ? 1 : -1) * ((n * 37) % 400),
				currency: n % 50 === 7 ? 'USD' : n % 100 === 9 ? 'CHF' : 'EUR',
				exponent: 2,
				type: n % 7 === 0 ? null : n % 60 === 11 ? 'other' : n % 5 ? 'expense' : 'income',
				source: 'csv'
			}))
		});
		// Filed elsewhere, with a part under Food: the category filter shows that part, once.
		for (let n = 0; n < 5; n++) {
			await prisma.transaction.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: deepId,
					accountId: deep.accountId,
					categoryId: deep.home,
					date: new Date('2026-02-01T00:00:00.000Z'),
					label: `order split ${n}`,
					amountCents: 50_000,
					type: 'expense',
					source: 'csv',
					splits: {
						create: [
							{ position: 0, amountCents: 49_900 - n, categoryId: deep.home },
							{ position: 1, amountCents: 100 + n, categoryId: deep.food }
						]
					}
				}
			});
		}
		await prisma.memberRate.create({
			data: {
				userId: deepId,
				currency: 'USD',
				date: new Date('2025-12-01T00:00:00.000Z'),
				rate: '2'
			}
		});
	});

	it.each([
		['asc', ''],
		['desc', ''],
		['asc', '&category=Food'],
		['desc', '&type=expense']
	])('gives on every page the rows of the search, %s%s', async (dir, filter) => {
		const query = `sort=amount:${dir}${filter}`;
		const first = await open(query, { as: deepId, rows: '100' });
		const last = first.pagination.totalPages;
		// The last pages start past the depth where the piles are counted (1,000 rows).
		if (!filter.includes('type')) expect(last).toBe(14);
		for (const page of [1, 2, 6, last - 2, last - 1, last]) {
			const [list, search] = await Promise.all(
				['', '&q=order', '&q=order&qMode=regex'].map((q) =>
					open(`${query}${q}&page=${page}`, { as: deepId, rows: '100' })
				)
			);
			expect(list.labels.length).toBeGreaterThan(0);
			expect([page, list.labels]).toEqual([page, search.labels]);
		}
	});
});
