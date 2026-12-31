import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import type { Denomination } from '$lib/domain/money';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { computeNetWorthTotal } from '$lib/domain/netWorth';
import { loadCashFlowForecast } from '$lib/server/forecast';
import { readNetWorthSeries } from '$lib/server/net-worth/service';
import { load as dashboardLoad } from '../../../routes/+page.server';
import { load as reportsLoad } from '../../../routes/reports/+page.server';
import { load as transactionsLoad } from '../../../routes/transactions/+page.server';
import { load as budgetsLoad } from '../../../routes/budgets/+page.server';
import { load as netWorthLoad } from '../../../routes/net-worth/+page.server';
import { load as upcomingBillsLoad } from '../../../routes/upcoming-bills/+page.server';
import { saveBudget } from '$lib/server/budget/dashboard';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1453, the #313 reproduction with a rate: −100.00 EUR and −100.00 GBP, with the member's own
 * rate of 0.85 GBP per EUR on that date, read 100.00 + 117.65 = 217.65 € on every page, and each
 * page counts the converted row (the « ≈ » line). A third row, in USD with no rate, is in no total
 * and counted as left out.
 *
 * The rate is a MEMBER rate, scoped to this user, so no other suite sharing the database can give
 * these rows a rate or take one away (ECB rates are shared by every member).
 *
 * Driven through the route loads, as #313's suite is: the false figure was on screen.
 */

env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const AMOUNT = 10_000;
/** 100.00 GBP ÷ 0.85, half away from zero. */
const AMOUNT_GBP_IN_EUR = 11_765;
const BALANCE = 100_000;
/** 1 000.00 GBP ÷ 0.85. */
const BALANCE_GBP_IN_EUR = 117_647;
const CONVERTED_GBP = { count: 1, currencies: ['GBP'] };
const LEFT_OUT_USD = { count: 1, currencies: ['USD'] };

let userId: string;

function event(path: string) {
	return requestEvent({
		locals: { user: { id: userId, email: 'converted@budgetpilot.invalid', role: 'USER' } },
		url: new URL(`http://localhost${path}`)
	});
}

function firstOfMonth(hour: number): Date {
	const now = new Date();
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, hour));
}

const denomination = (currency: string): Denomination => ({ currency, exponent: 2 });

beforeAll(async () => {
	({ id: userId } = await prisma.user.create({
		data: {
			email: `converted-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	}));
	await prisma.memberRate.create({
		data: { userId, currency: 'GBP', date: firstOfMonth(0), rate: '0.85' }
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Courses', nameKey: computeNameKey('Courses') },
		select: { id: true }
	});
	await prisma.monthlyBudget.create({
		data: {
			...denomination('EUR'),
			userId,
			categoryName: 'Courses',
			categoryNameKey: computeNameKey('Courses'),
			amountCents: BigInt(50_000)
		}
	});
	for (const currency of ['EUR', 'GBP', 'USD']) {
		const account = await prisma.account.create({
			data: {
				...denomination(currency),
				userId,
				name: `Compte ${currency}`,
				nameKey: computeNameKey(`Compte ${currency}`),
				source: 'csv'
			},
			select: { id: true }
		});
		await prisma.transaction.create({
			data: {
				...denomination(currency),
				userId,
				accountId: account.id,
				categoryId: category.id,
				date: firstOfMonth(12),
				label: `CB SUPERMARCHE ${currency}`,
				amountCents: BigInt(AMOUNT),
				type: 'expense',
				source: 'csv'
			}
		});
	}
	for (const currency of ['EUR', 'GBP']) {
		const netWorth = await prisma.netWorthAccount.create({
			data: {
				...denomination(currency),
				userId,
				name: `Courant ${currency}`,
				type: 'checking',
				balanceCents: BigInt(BALANCE)
			},
			select: { id: true }
		});
		await prisma.netWorthSnapshot.create({
			data: {
				...denomination(currency),
				userId,
				accountId: netWorth.id,
				type: 'checking',
				balanceCents: BigInt(BALANCE),
				capturedAt: firstOfMonth(12)
			}
		});
	}
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: userId } });
});

type Counted = { leftOut: unknown; converted: unknown };

describe('#1453: every total in the base, each row converted at its date', () => {
	it('dashboard: the tiles add the GBP row at its rate, and count it as converted', async () => {
		const data = (await dashboardLoad(event('/'))) as Counted & {
			summary: { expenseCents: number };
		};
		expect(data.summary.expenseCents).toBe(AMOUNT + AMOUNT_GBP_IN_EUR);
		// The GBP transaction and the GBP checking account the forecast's anchor converted.
		expect(data.converted).toEqual({ count: 2, currencies: ['GBP'] });
		expect(data.leftOut).toEqual(LEFT_OUT_USD);
	});

	it('reports: the period total adds the GBP row at its rate', async () => {
		const data = (await reportsLoad(event('/reports'))) as Counted & {
			report: { expenseCents: number };
		};
		expect(data.report.expenseCents).toBe(AMOUNT + AMOUNT_GBP_IN_EUR);
		// The GBP transaction alone: the period view draws no checking balance (#1584).
		expect(data.converted).toEqual(CONVERTED_GBP);
		expect(data.leftOut).toEqual(LEFT_OUT_USD);
	});

	it('/transactions: the band adds the GBP row at its rate (SQL path)', async () => {
		const data = (await transactionsLoad(event('/transactions'))) as Counted & {
			transactions: unknown[];
			filteredTotals: { expenseCents: number };
		};
		expect(data.transactions).toHaveLength(3);
		expect(data.filteredTotals.expenseCents).toBe(AMOUNT + AMOUNT_GBP_IN_EUR);
		expect(data.converted).toEqual(CONVERTED_GBP);
		expect(data.leftOut).toEqual(LEFT_OUT_USD);
	});

	// Totalled by the database, then in memory (#1904).
	it.each(['', '&qMode=regex'])('/transactions?q=…%s adds it too', async (mode) => {
		const data = (await transactionsLoad(
			event(`/transactions?q=supermarche${mode}`)
		)) as Counted & {
			filteredTotals: { expenseCents: number };
		};
		expect(data.filteredTotals.expenseCents).toBe(AMOUNT + AMOUNT_GBP_IN_EUR);
		expect(data.converted).toEqual(CONVERTED_GBP);
		expect(data.leftOut).toEqual(LEFT_OUT_USD);
	});

	it('/budgets: spend against the EUR budget includes the converted GBP row', async () => {
		const data = (await budgetsLoad(event('/budgets'))) as Counted & {
			budgets: Array<{ categoryName: string; spentCents: number }>;
		};
		expect(data.budgets.map((b) => [b.categoryName, b.spentCents])).toEqual([
			['Courses', AMOUNT + AMOUNT_GBP_IN_EUR]
		]);
		expect(data.converted).toEqual(CONVERTED_GBP);
		expect(data.leftOut).toEqual(LEFT_OUT_USD);
	});

	it('/net-worth: headline and curve add the GBP account at its rate', async () => {
		const data = (await netWorthLoad(event('/net-worth'))) as Counted & {
			accounts: unknown[];
			totalsAccounts: Array<{
				currency: string;
				exponent: number;
				balanceCents: number;
				type: never;
			}>;
			totalsCurrency: Denomination;
		};
		expect(data.accounts).toHaveLength(2);
		expect(computeNetWorthTotal(data.totalsAccounts, data.totalsCurrency)).toBe(
			BALANCE + BALANCE_GBP_IN_EUR
		);
		const { points: series } = await readNetWorthSeries(userId);
		expect(series.at(-1)?.totalCents).toBe(BALANCE + BALANCE_GBP_IN_EUR);
		expect(data.converted).toEqual(CONVERTED_GBP);
	});

	it('/upcoming-bills: counts the converted row and the one with no rate', async () => {
		const data = (await upcomingBillsLoad(event('/upcoming-bills'))) as Counted;
		expect(data.converted).toEqual(CONVERTED_GBP);
		expect(data.leftOut).toEqual(LEFT_OUT_USD);
	});

	it('forecast: the starting balance adds the GBP checking account at its rate', async () => {
		const forecast = await loadCashFlowForecast(userId, 30);
		expect(forecast.ledger.days[forecast.ledger.todayIndex].balanceCents).toBe(
			BALANCE + BALANCE_GBP_IN_EUR
		);
	});

	// R4: nothing converted is stored. The rows still hold what the bank said.
	it('stores nothing converted', async () => {
		const gbp = await prisma.transaction.findFirstOrThrow({
			where: { userId, currency: 'GBP' },
			select: { amountCents: true }
		});
		expect(gbp.amountCents).toBe(AMOUNT);
	});
});

// #1456 meets #1453: what a budget carries is last month's limit minus last month's spend, and that
// spend converts at each row's date like every other figure. Its own member, so the main suite's
// month is untouched.
describe('#1453: the carried amount converts the foreign spend of last month', () => {
	let carryUserId: string;
	afterAll(async () => {
		await prisma.user.deleteMany({ where: { id: carryUserId } });
	});

	it('carries 500.00 − 117.65 = 382.35 from a month with one GBP expense', async () => {
		({ id: carryUserId } = await prisma.user.create({
			data: {
				email: `carry-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			},
			select: { id: true }
		}));
		const now = new Date();
		const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
		const lastMonthKey = lastMonth.toISOString().slice(0, 7);
		await prisma.memberRate.create({
			data: { userId: carryUserId, currency: 'GBP', date: lastMonth, rate: '0.85' }
		});
		const category = await prisma.category.create({
			data: { userId: carryUserId, name: 'Courses', nameKey: computeNameKey('Courses') },
			select: { id: true }
		});
		const account = await prisma.account.create({
			data: {
				...denomination('GBP'),
				userId: carryUserId,
				name: 'Compte GBP',
				nameKey: computeNameKey('Compte GBP'),
				source: 'csv'
			},
			select: { id: true }
		});
		await prisma.transaction.create({
			data: {
				...denomination('GBP'),
				userId: carryUserId,
				accountId: account.id,
				categoryId: category.id,
				date: new Date(lastMonth.getTime() + 12 * 3_600_000),
				label: 'CB SUPERMARCHE GBP',
				amountCents: BigInt(AMOUNT),
				type: 'expense',
				source: 'csv'
			}
		});
		await saveBudget(carryUserId, { category: 'Courses', limit: '500', carry: 'true' });
		await prisma.monthlyBudget.updateMany({
			where: { userId: carryUserId },
			data: { carryFromMonth: lastMonthKey }
		});
		const data = (await budgetsLoad(
			requestEvent({
				locals: { user: { id: carryUserId, email: 'carry@budgetpilot.invalid', role: 'USER' } },
				url: new URL('http://localhost/budgets')
			})
		)) as Counted & { budgets: Array<{ categoryName: string; carriedCents: number }> };
		expect(data.budgets.map((b) => [b.categoryName, b.carriedCents])).toEqual([
			['Courses', 50_000 - AMOUNT_GBP_IN_EUR]
		]);
		expect(data.converted).toEqual(CONVERTED_GBP);
	});
});
