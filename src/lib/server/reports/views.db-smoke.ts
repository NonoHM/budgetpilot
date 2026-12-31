import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import { reportMonths } from '$lib/domain/incomeExpenseByMonth';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { buildIncomeExpenseByMonth } from '$lib/testing/incomeExpenseByMonth';
import { requestEvent } from '$lib/testing/requestEvent';
import { load } from '../../../routes/reports/+page.server';
import { readIncomeExpenseByMonth, readTransactionsForRange, reportMonthsRange } from './read';

/**
 * #1907 and #435, on a real engine: each view of /reports reads its own rows and no other's, the
 * months the database adds up are those of the rows, and a month in progress is compared with the
 * same days of the one before. Rows are counted, not seconds (#1772).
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

/** The day of every transaction handed out by a batched read, once per time it was. */
const read = vi.hoisted(() => [] as string[]);
vi.mock('$lib/server/transactions/batch', async (importOriginal) => {
	const original = await importOriginal<typeof import('$lib/server/transactions/batch')>();
	const collectAllTransactions: typeof original.collectAllTransactions = async (...args) => {
		const rows = await original.collectAllTransactions(...args);
		read.push(
			...rows.map((row) => (row as unknown as { date: Date }).date.toISOString().slice(0, 10))
		);
		return rows;
	};
	return { ...original, collectAllTransactions };
});

const EUR = { currency: 'EUR', exponent: 2 };
const USD = { currency: 'USD', exponent: 2 };
const JPY = { currency: 'JPY', exponent: 0 };
const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
const members: string[] = [];

async function member() {
	const { id: userId } = await prisma.user.create({
		data: {
			email: `reports-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	members.push(userId);
	const { id: categoryId } = await prisma.category.create({
		data: { userId, name: 'Food', nameKey: computeNameKey('Food') },
		select: { id: true }
	});
	const { id: accountId } = await prisma.account.create({
		data: { ...EUR, userId, name: 'Import', nameKey: computeNameKey('Import'), source: 'csv' },
		select: { id: true }
	});
	const add = async (date: string, cents: number, more: object = {}) =>
		(
			await prisma.transaction.create({
				data: {
					...EUR,
					userId,
					accountId,
					categoryId,
					date: at(date),
					label: `Row ${date}`,
					amountCents: BigInt(cents),
					type: cents < 0 ? 'expense' : 'income',
					source: 'csv',
					...more
				},
				select: { id: true }
			})
		).id;
	return { userId, categoryId, add };
}

const open = async (userId: string, query = '') =>
	(await load(
		requestEvent({
			locals: { user: { id: userId, email: 'reports@budgetpilot.invalid', role: 'USER' } },
			url: new URL(`http://localhost/reports${query}`)
		}) as never
	)) as Exclude<Awaited<ReturnType<typeof load>>, void>;

const setToday = (day: string) =>
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T10:00:00.000Z`) });

beforeEach(() => {
	setToday('2026-08-03');
	read.length = 0;
});
afterEach(() => {
	vi.useRealTimers();
});
afterAll(async () => {
	// Transactions before categories: see parameterLimit.db-smoke.ts.
	await prisma.transaction.deleteMany({ where: { userId: { in: members } } });
	await prisma.user.deleteMany({ where: { id: { in: members } } });
});

describe('what each view reads', () => {
	let userId: string;
	beforeAll(async () => {
		const mine = await member();
		userId = mine.userId;
		for (const day of [
			'2024-01-01',
			'2025-08-01',
			'2025-08-03',
			'2026-06-30',
			'2026-07-01',
			'2026-07-03',
			'2026-07-04',
			'2026-08-02'
		]) {
			await mine.add(day, -1_000);
		}
	});

	it('the period: its days, and those it is compared with', async () => {
		await open(userId);
		expect(read.sort()).toEqual(['2026-07-01', '2026-07-03', '2026-08-02']);
	});

	it('the months: no row at all, the database adds them up', async () => {
		const { incomeExpenseByMonth } = await open(userId, '?view=monthly');
		expect(incomeExpenseByMonth.at(-2)).toMatchObject({ month: '2026-07', expenseCents: 3_000 });
		expect(read).toEqual([]);
	});

	it('the forecast: its twelve months, once', async () => {
		await open(userId, '?view=forecast');
		expect(read.sort()).toEqual([
			'2025-08-03',
			'2026-06-30',
			'2026-07-01',
			'2026-07-03',
			'2026-07-04',
			'2026-08-02'
		]);
	});
});

describe('the months the database adds up', () => {
	const months = reportMonths('2026-08-03');
	const { from, to } = reportMonthsRange(months);
	const added = async (userId: string) => {
		const { months: found, coverage } = await readIncomeExpenseByMonth(userId, months);
		// The same months added up from the rows, by the rule of the period report.
		const rows = await readTransactionsForRange(userId, from, to);
		expect(found).toEqual(buildIncomeExpenseByMonth(rows.allocations, months));
		expect(coverage).toEqual(rows.coverage);
		return {
			coverage,
			figures: Object.fromEntries(
				found
					.filter(({ incomeCents, expenseCents }) => incomeCents || expenseCents)
					.map((each) => [each.month, [each.incomeCents, each.expenseCents]])
			)
		};
	};

	it('count each row by its kind, whatever sign it is stored with, and no transfer', async () => {
		const { userId, categoryId, add } = await member();
		const other = await member();
		await other.add('2026-05-10', -77_777);
		await add('2025-07-31', -99_999);
		await add('2025-08-01', -100);
		await add('2026-08-31', -200);
		await add('2026-09-01', -99_999);
		// An import stores the amount without its sign.
		await add('2026-05-10', 5_000, { type: 'expense' });
		await add('2026-05-10', -3_000);
		await add('2026-05-31', 20_000);
		await add('2026-05-11', -40, { type: 'income' });
		await add('2026-05-12', -7, { type: null });
		await add('2026-05-12', 9, { type: null });
		await add('2026-05-13', -60_000, { natureManual: 'transfer' });
		await add('2026-05-13', -11, { natureManual: 'fee' });
		const split = await add('2026-05-14', -1_000);
		await prisma.transactionSplit.createMany({
			data: [-600n, -400n].map((amountCents, position) => ({
				transactionId: split,
				categoryId,
				amountCents,
				position
			}))
		});
		const out = await add('2026-05-15', -50_000);
		const back = await add('2026-06-01', 50_000, { transferPairId: out });
		await prisma.transaction.update({ where: { id: out }, data: { transferPairId: back } });

		expect((await added(userId)).figures).toEqual({
			'2025-08': [0, 100],
			'2026-05': [20_049, 9_018],
			'2026-08': [0, 200]
		});
	});

	it('convert each row of another currency at its own date, and count the ones left out', async () => {
		const { userId, add } = await member();
		await prisma.memberRate.createMany({
			data: [
				{ userId, currency: 'USD', date: at('2026-03-01'), rate: '1.10' },
				{ userId, currency: 'USD', date: at('2026-03-10'), rate: '2.00' }
			]
		});
		await add('2026-03-05', -1_000);
		// 3.03 and 3.03, not their sum converted.
		await add('2026-03-05', -333, USD);
		await add('2026-03-05', -333, USD);
		await add('2026-03-10', 1_000, USD);
		await add('2026-03-11', -9_000, { ...USD, natureManual: 'transfer' });
		await add('2026-03-12', -5_000, JPY);
		await add('2026-09-01', -5_000, JPY);

		const { figures, coverage } = await added(userId);
		expect(figures).toEqual({ '2026-03': [500, 1_606] });
		expect(coverage).toEqual({
			converted: { count: 4, currencies: ['USD'] },
			leftOut: { count: 1, currencies: ['JPY'] }
		});
	});

	it('count a transfer in another currency when it is the only foreign row', async () => {
		const { userId, add } = await member();
		await add('2026-03-12', -5_000, { ...JPY, natureManual: 'transfer' });

		expect(await added(userId)).toEqual({
			figures: {},
			coverage: {
				converted: { count: 0, currencies: [] },
				leftOut: { count: 1, currencies: ['JPY'] }
			}
		});
	});
});

describe('a month in progress (#435)', () => {
	let userId: string;
	beforeAll(async () => {
		const mine = await member();
		userId = mine.userId;
		await mine.add('2026-07-02', -5_000);
		await mine.add('2026-07-03', 1_000);
		await mine.add('2026-07-20', -80_000);
		await mine.add('2026-08-03', -6_000);
		// Typed in ahead.
		await mine.add('2026-08-28', 200_000);
	});

	it('is compared with the same days of the month before', async () => {
		const { report } = await open(userId);
		expect(report).toMatchObject({ incomeCents: 200_000, expenseCents: 6_000 });
		expect(report.previousMonth).toMatchObject({
			incomeDeltaCents: -1_000,
			expenseDeltaCents: 1_000,
			balanceDeltaCents: -2_000
		});
	});

	it('is compared whole on its last day', async () => {
		setToday('2026-08-31');
		expect((await open(userId)).report.previousMonth).toMatchObject({
			incomeDeltaCents: 199_000,
			expenseDeltaCents: -79_000
		});
	});

	it('is not compared with days that hold nothing', async () => {
		setToday('2026-08-01');
		expect((await open(userId)).report.previousMonth).toBeUndefined();
	});

	it.each([
		['a rate for both', 'USD', 'USD', { compared: true, converted: 2, leftOut: 0 }],
		['none for the days before', 'JPY', 'EUR', { compared: false, converted: 0, leftOut: 0 }],
		['none for the days so far', 'EUR', 'JPY', { compared: false, converted: 0, leftOut: 1 }]
	])('is compared only when no row was left out: %s', async (_name, before, now, expected) => {
		const mine = await member();
		await prisma.memberRate.create({
			data: { userId: mine.userId, currency: 'USD', date: at('2026-07-01'), rate: '2.00' }
		});
		const kinds = { EUR, USD, JPY } as Record<string, typeof EUR>;
		await mine.add('2026-07-01', -300);
		await mine.add('2026-08-01', -500);
		await mine.add('2026-07-02', -100, kinds[before]);
		await mine.add('2026-08-02', -200, kinds[now]);

		const { report, converted, leftOut } = await open(mine.userId);
		expect({
			compared: report.previousMonth !== undefined,
			converted: converted.count,
			leftOut: leftOut.count
		}).toEqual(expected);
	});
});
