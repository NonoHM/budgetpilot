import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import type { BudgetProposal } from '$lib/domain/budgetPrefill';
import { prisma } from '$lib/server/db';
import { readBudgetCategoryOptions } from '$lib/server/budget/dashboard';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { requestEvent } from '$lib/testing/requestEvent';
import { load } from '../../../routes/budgets/+page.server';

/**
 * #1907, on a real engine: what /budgets reads of a long history, and that its figures are the ones
 * worked out by hand below. Rows are counted, not seconds (#1772).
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

const EUR = { currency: 'EUR', exponent: 2 };
const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
/** `Food` as the category is named, then as members typed it on a transaction. */
const SPELLINGS = ['Food', 'food', 'Food ', 'Fóod'];
let userId: string;

beforeAll(async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T10:00:00.000Z') });
	const member = await prisma.user.create({
		data: {
			email: `budget-reads-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	userId = member.id;
	const category = async (name: string) =>
		(
			await prisma.category.create({
				data: { userId, name, nameKey: computeNameKey(name) },
				select: { id: true }
			})
		).id;
	const [food, home] = [await category('Food'), await category('Home')];
	await prisma.monthlyBudget.create({
		data: {
			...EUR,
			userId,
			categoryName: 'Food',
			categoryNameKey: computeNameKey('Food'),
			amountCents: 50_000n,
			carryFromMonth: '2026-09'
		}
	});
	await prisma.memberRate.create({
		data: { userId, currency: 'USD', date: at('2024-01-01'), rate: '2' }
	});
	const account = await prisma.account.create({
		data: { ...EUR, userId, name: 'Import', nameKey: computeNameKey('Import'), source: 'csv' },
		select: { id: true }
	});
	const row = (date: string, cents: number, categoryId: string, more: object = {}) => ({
		...EUR,
		id: crypto.randomUUID(),
		userId,
		accountId: account.id,
		categoryId,
		date: at(date),
		label: `ROW ${date} ${cents}`,
		amountCents: BigInt(cents),
		type: cents > 0 ? 'income' : 'expense',
		source: 'csv',
		...more
	});
	// 18 months: 100 and 60 of food, 30 and 10 of which are for the home, 20 dollars at 2 for a euro,
	// 5 yen with no rate, a rent and a salary.
	const rows = Array.from({ length: 18 }, (_, back) => {
		const month = new Date(Date.UTC(2026, 10 - back, 1)).toISOString().slice(0, 7);
		return [
			row(`${month}-02`, 200_000, home),
			row(`${month}-05`, -80_000, home),
			row(`${month}-08`, -10_000, home, {
				manualCategory: SPELLINGS[back % SPELLINGS.length],
				manualCategoryKey: computeNameKey('Food')
			}),
			row(`${month}-12`, -6_000, food, { label: 'HYPERMARKET' }),
			row(`${month}-14`, -2_000, food, { currency: 'USD' }),
			row(`${month}-20`, -5, food, { currency: 'JPY', exponent: 0 })
		];
	}).flat();
	await prisma.transaction.createMany({ data: rows });
	await prisma.transactionSplit.createMany({
		data: rows
			.filter(({ label }) => label === 'HYPERMARKET')
			.flatMap(({ id: transactionId }) => [
				{ transactionId, categoryId: food, amountCents: -5_000n, position: 0 },
				{ transactionId, categoryId: home, amountCents: -1_000n, position: 1 }
			])
	});
});

afterAll(async () => {
	vi.useRealTimers();
	// Transactions before categories: see parameterLimit.db-smoke.ts.
	await prisma.transaction.deleteMany({ where: { userId } });
	await prisma.user.deleteMany({ where: { id: userId } });
});

beforeEach(() => {
	read.length = 0;
});

const open = async (query = '') =>
	(await load(
		requestEvent({
			locals: { user: { id: userId, email: 'member@budgetpilot.invalid', role: 'USER' } },
			url: new URL(`http://localhost/budgets${query}`)
		}) as never
	)) as Exclude<Awaited<ReturnType<typeof load>>, void>;

const count = (from: string, to: string, type?: 'expense') =>
	prisma.transaction.count({ where: { userId, type, date: { gte: at(from), lt: at(to) } } });

describe('/budgets', () => {
	it('reads each expense once, from the month the carry starts', async () => {
		const { budgets, converted, leftOut } = await open();
		// 100, 50 of the split 60, and 20 dollars at 2: 160 a month out of 500. September and October
		// leave 340 each.
		expect(budgets[0]).toMatchObject({ spentCents: 16_000, carriedCents: 68_000 });
		expect(converted).toEqual({ count: 3, currencies: ['USD'] });
		expect(leftOut).toEqual({ count: 3, currencies: ['JPY'] });
		expect(new Set(read).size).toBe(read.length);
		expect(read).toHaveLength(await count('2026-09-01', '2026-12-01', 'expense'));
	});

	it('reads the year behind the proposals once, months averaged included', async () => {
		const { prefill } = await open('?fill=6');
		expect(prefill?.months).toHaveLength(6);
		const proposals: BudgetProposal[] = prefill?.proposals ?? [];
		expect(proposals.find((row: BudgetProposal) => row.categoryName === 'Food')).toMatchObject({
			currentCents: 50_000,
			proposedCents: 16_000,
			source: 'average'
		});
		expect(read).toHaveLength(
			(await count('2026-09-01', '2026-12-01', 'expense')) +
				(await count('2025-11-15', '2026-11-16'))
		);
	});

	it('offers every spelling of a category, without reading a row for it', async () => {
		const rows = vi.spyOn(prisma.transaction, 'findMany');
		try {
			// `Food ` is offered as it is stored: MariaDB alone would hold the four for one.
			expect((await readBudgetCategoryOptions(userId)).sort()).toEqual(
				[...SPELLINGS, 'Home'].sort()
			);
			expect(rows).not.toHaveBeenCalled();
		} finally {
			rows.mockRestore();
		}
	});
});
