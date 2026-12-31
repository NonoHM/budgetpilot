import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import {
	readDashboardDataForRange,
	readSpendingByMonth,
	shareDashboardReads
} from '$lib/server/budget/dashboard';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { countForeignTransactions } from '$lib/server/money/totalsCurrency';
import { readBillsMonth } from '$lib/server/upcoming-bills/service';
import { requestEvent } from '$lib/testing/requestEvent';
import { load } from '../../../routes/+page.server';

/**
 * #1902, on a real engine: the dashboard reads each month once however many blocks show it, and each
 * block still gets what its own read would have given it. Rows are counted, not seconds (#1772).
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
env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

/** The id of every transaction handed out by a batched read, once per time it was. */
const read = vi.hoisted(() => [] as string[]);
vi.mock('$lib/server/transactions/batch', async (importOriginal) => {
	const original = await importOriginal<typeof import('$lib/server/transactions/batch')>();
	const collectAllTransactions: typeof original.collectAllTransactions = async (...args) => {
		const rows = await original.collectAllTransactions(...args);
		read.push(...rows.map((row) => (row as unknown as { id: string }).id));
		return rows;
	};
	return { ...original, collectAllTransactions };
});

const NOW = '2026-11-15T10:00:00.000Z';
const EUR = { currency: 'EUR', exponent: 2 };
const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
const members: string[] = [];
let userId: string;
let otherId: string;

/** 30 months up to the end of the current one: a salary, a rent, purchases, one of them split, and
 *  one in dollars with a rate and one in yen without. `carryFromMonth` is of the only budget. */
async function member(carryFromMonth: string | null) {
	const { id } = await prisma.user.create({
		data: {
			email: `shared-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	members.push(id);
	const categories = new Map<string, string>();
	for (const name of ['Home', 'Food', 'Savings', 'Pay']) {
		const created = await prisma.category.create({
			data: { userId: id, name, nameKey: computeNameKey(name) },
			select: { id: true }
		});
		categories.set(name, created.id);
	}
	await prisma.categoryNatureMapping.create({
		data: {
			userId: id,
			categoryName: 'Savings',
			categoryNameKey: computeNameKey('Savings'),
			nature: 'investment'
		}
	});
	await prisma.monthlyBudget.create({
		data: {
			...EUR,
			userId: id,
			categoryName: 'Food',
			categoryNameKey: computeNameKey('Food'),
			amountCents: 50_000n,
			carryFromMonth
		}
	});
	await prisma.memberRate.create({
		data: { userId: id, currency: 'USD', date: at('2024-01-01'), rate: '1.10' }
	});
	const account = await prisma.account.create({
		data: { ...EUR, userId: id, name: 'Import', nameKey: computeNameKey('Import'), source: 'csv' },
		select: { id: true }
	});
	const row = (
		date: string,
		label: string,
		cents: number,
		category: string,
		more: object = {}
	) => ({
		...EUR,
		id: crypto.randomUUID(),
		userId: id,
		accountId: account.id,
		categoryId: categories.get(category)!,
		date: at(date),
		label,
		amountCents: BigInt(cents),
		type: cents > 0 ? 'income' : 'expense',
		source: 'csv',
		...more
	});
	const rows = Array.from({ length: 30 }, (_, back) => {
		const month = new Date(Date.UTC(2026, 10 - back, 1)).toISOString().slice(0, 7);
		return [
			row(`${month}-02`, 'SALARY ACME', 200_000, 'Pay'),
			row(`${month}-05`, 'RENT AGENCY', -80_000, 'Home'),
			row(`${month}-08`, `MARKET ${back}`, -4_000 - back * 37, 'Food'),
			row(`${month}-10`, 'MARKET REFUND', 700, 'Food'),
			row(`${month}-12`, 'HYPERMARKET', -9_000, 'Food'),
			row(`${month}-14`, 'BOOKS', -2_000, 'Home', { currency: 'USD' }),
			row(`${month}-20`, 'TEA', -3_000, 'Food', { currency: 'JPY', exponent: 0 })
		];
	}).flat();
	// What no month repeats, so the replayed months miss by something.
	rows.push(row('2026-03-25', 'DENTIST', -30_000, 'Home'));
	await prisma.transaction.createMany({ data: rows });
	await prisma.transactionSplit.createMany({
		data: rows
			.filter(({ label }) => label === 'HYPERMARKET')
			.flatMap(({ id: transactionId }) => [
				{ transactionId, categoryId: categories.get('Food')!, amountCents: -6_000n, position: 0 },
				{ transactionId, categoryId: categories.get('Savings')!, amountCents: -3_000n, position: 1 }
			])
	});
	return id;
}

beforeAll(async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
	userId = await member('2026-08');
	otherId = await member(null);
});

afterAll(async () => {
	vi.useRealTimers();
	// Transactions before categories: see parameterLimit.db-smoke.ts.
	await prisma.transaction.deleteMany({ where: { userId: { in: members } } });
	await prisma.user.deleteMany({ where: { id: { in: members } } });
});

beforeEach(() => {
	read.length = 0;
});

const open = async (query = '', id = otherId) =>
	(await load(
		requestEvent({
			locals: { user: { id, email: 'member@budgetpilot.invalid', role: 'USER' } },
			url: new URL(`http://localhost/${query}`)
		}) as never
	)) as Exclude<Awaited<ReturnType<typeof load>>, void>;

const countIn = (from: string, to: string) =>
	prisma.transaction.count({ where: { userId: otherId, date: { gte: at(from), lt: at(to) } } });

describe('the dashboard', () => {
	// The month-end range replays a second year here, which reaches back 25 months.
	it('reads each transaction once', async () => {
		const page = await open();
		expect(page.cashFlowForecast.monthEndRange?.state).toBe('range');
		expect(new Set(read).size).toBe(read.length);
		expect(read).toHaveLength(await countIn('2024-10-01', '2026-12-01'));
	});

	it('reads each transaction once for a budget that carries what is left', async () => {
		const page = await open('', userId);
		expect(page.budgets[0].carriedCents).toBeGreaterThan(0);
		expect(new Set(read).size).toBe(read.length);
	});

	// The second year is read for the range alone, so a period inside it is read by the tiles too. The
	// count of the other currencies comes on top where the period is apart from the shared read: two
	// rows a month.
	it.each([
		['one that meets the last twelve months', '2025-09-01', '2026-01-31', '2025-11-15', 0],
		['one apart from them', '2024-11-01', '2024-12-31', '2025-01-01', 4]
	])('reads a past period twice at most, %s', async (_name, from, to, until, foreign) => {
		await open(`?period=custom&from=${from}&to=${to}`);
		expect(read.length - new Set(read).size).toBe((await countIn(from, until)) + foreign);
	});

	it('leaves the second year unread where it cannot change the range', async () => {
		const checking = await prisma.netWorthAccount.create({
			data: {
				...EUR,
				userId: otherId,
				name: 'Checking',
				type: 'checking',
				balanceCents: 100_000n,
				snapshots: {
					create: {
						...EUR,
						userId: otherId,
						type: 'checking',
						balanceCents: 100_000n,
						capturedAt: new Date('2026-11-01T12:00:00.000Z')
					}
				}
			},
			select: { id: true }
		});
		try {
			const page = await open();
			expect(page.cashFlowForecast.monthEndRange?.state).toBe('balance-behind');
			expect(read).toHaveLength(await countIn('2025-11-15', '2026-12-01'));
		} finally {
			await prisma.netWorthAccount.delete({ where: { id: checking.id } });
		}
	});
});

describe('the upcoming bills', () => {
	it.each(['2026-11', '2025-11', '2026-12'])(
		'reads the last twelve months once for %s, the other currencies included',
		async (month) => {
			const { coverage } = await readBillsMonth(otherId, month);

			expect(new Set(read).size).toBe(read.length);
			expect(read).toHaveLength(await countIn('2025-11-15', '2026-11-16'));
			const window = { date: { gte: at('2025-11-15'), lt: at('2026-11-16') } };
			expect(coverage).toEqual(
				await countForeignTransactions(otherId, window, { currency: 'EUR', exponent: 2 })
			);
			expect(coverage.converted.count).toBeGreaterThan(0);
			expect(coverage.leftOut.count).toBeGreaterThan(0);
		}
	);
});

describe('shareDashboardReads', () => {
	const window = { from: at('2025-11-15'), to: at('2026-12-01') };
	const month = (from: string, to: string) => ({
		from: at(from),
		to: at(to),
		budgetMonth: from.slice(0, 7)
	});

	it.each([
		['the whole window', month('2025-11-15', '2026-12-01')],
		['the current month, days to come included', month('2026-11-01', '2026-12-01')],
		['up to today', month('2025-11-15', '2026-11-16')],
		['a past month', month('2026-03-01', '2026-04-01')],
		['a month that carries from before the window', month('2026-11-01', '2026-12-01'), '2024-06'],
		['a range that leaves the window', month('2025-10-01', '2026-02-01')],
		['a range before it', month('2024-10-01', '2024-11-01')],
		['a range with nothing in it', month('2026-11-21', '2026-11-22')]
	])('gives what a read of its own gives: %s', async (_name, range, carryFromMonth = '2026-08') => {
		await prisma.monthlyBudget.updateMany({ where: { userId }, data: { carryFromMonth } });
		const { readRange } = shareDashboardReads(userId, window);
		for (const options of [{}, { withCarry: true }]) {
			const alone = await readDashboardDataForRange(userId, range, options);
			expect(await readRange(userId, range, options)).toEqual(alone);
		}
	});

	it('counts what the window did with the other currencies', async () => {
		const { coverage } = shareDashboardReads(userId, window);
		const alone = await readDashboardDataForRange(userId, { ...window, budgetMonth: '2026-11' });
		expect(alone.coverage.converted.count).toBeGreaterThan(0);
		expect(alone.coverage.leftOut.count).toBeGreaterThan(0);
		expect(await coverage()).toEqual(alone.coverage);
	});

	it.each([
		['months it holds', '2026-06-01', '2026-11-01'],
		['months from before it', '2025-06-01', '2026-02-01'],
		['months past its end', '2026-10-01', '2027-02-01']
	])('gives the spending a read of its own gives: %s', async (_name, from, to) => {
		// This member alone pays one in the window, and one after its end that only a read of its own holds.
		const [{ id: _id, ...one }] = await prisma.transaction.findMany({
			where: { userId, type: 'expense' },
			omit: { createdAt: true, updatedAt: true },
			take: 1
		});
		const added = [];
		for (const day of ['2026-01-06', '2026-07-06', '2027-01-06']) {
			const data = { ...one, date: at(day) };
			added.push((await prisma.transaction.create({ data, select: { id: true } })).id);
		}
		try {
			const { spendingByMonth } = shareDashboardReads(userId, window);
			for (const reader of [userId, otherId]) {
				const alone = await readSpendingByMonth(reader, at(from), at(to), EUR);
				expect(alone.size).toBeGreaterThan(0);
				expect(await spendingByMonth(reader, at(from), at(to), EUR)).toEqual(alone);
			}
		} finally {
			await prisma.transaction.deleteMany({ where: { id: { in: added } } });
		}
	});

	it('gives another member their own rows, never the ones it holds', async () => {
		const { readRange } = shareDashboardReads(userId, window);
		const range = month('2026-03-01', '2026-04-01');
		const mine = await readRange(userId, range);
		const theirs = await readRange(otherId, range);
		expect(theirs).toEqual(await readDashboardDataForRange(otherId, range));
		const ids = new Set(mine.transactions.map(({ id }) => id));
		expect(theirs.transactions.length).toBeGreaterThan(0);
		expect(theirs.transactions.some(({ id }) => ids.has(id))).toBe(false);
	});

	it('reads its window once, however many parts are asked for at the same time', async () => {
		const { readRange } = shareDashboardReads(userId, window);
		await Promise.all([
			readRange(userId, month('2026-11-01', '2026-12-01')),
			readRange(userId, month('2026-10-01', '2026-11-01')),
			readRange(userId, month('2025-11-15', '2026-11-16'))
		]);
		expect(new Set(read).size).toBe(read.length);
	});
});
