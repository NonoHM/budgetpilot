import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import type { Denomination } from '$lib/domain/money';
import { computeNameKey } from '$lib/server/naming/nameKey';
import {
	buildNetWorthAssetBreakdown,
	computeNegativeBalanceTotal,
	computeNetWorthTotal
} from '$lib/domain/netWorth';
import { loadCashFlowForecast } from '$lib/server/forecast';
import { readNetWorthSeries, recordSyncedBalance } from '$lib/server/net-worth/service';
import {
	BudgetExistsError,
	readMonthlyBudgets,
	saveBudget,
	updateBudget
} from '$lib/server/budget/dashboard';
import { createSavingsGoal, readSavingsGoals } from '$lib/server/savings-goals/service';
import { load as dashboardLoad } from '../../../routes/+page.server';
import { load as reportsLoad } from '../../../routes/reports/+page.server';
import { load as transactionsLoad } from '../../../routes/transactions/+page.server';
import { load as budgetsLoad } from '../../../routes/budgets/+page.server';
import { load as netWorthLoad } from '../../../routes/net-worth/+page.server';
import { load as upcomingBillsLoad } from '../../../routes/upcoming-bills/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #313, measured: one −100.00 expense in a EUR account and one in a GBP account, and every total
 * in the application read −200,00 €. The two amounts were added cent for cent as one unit.
 *
 * The ruling (#746, 2026-12-03): every total is in the member's totals currency, and a row in any
 * other currency is LEFT OUT AND COUNTED, never added at 1:1. Until C4 (#1453) converts, every
 * foreign row is a row with no rate, so this suite asserts the guard alone: each page's figures
 * hold the EUR row only, and each page counts the GBP row it left out.
 *
 * Driven through the route loads, not the helpers, because the false figure was on screen: a test
 * of the helper would go green on a page that summed its own way.
 */

env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly. It refuses to fall back to the ' +
			'default local SQLite file.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'DATABASE_URL points at dev.db, the default local development database. Point it at a ' +
			'throwaway database instead.'
	);
}

const AMOUNT = 10_000;
const BALANCE = 100_000;
const GBP_LEFT_OUT = { count: 1, currencies: ['GBP'] };

let userId: string;

function event(path: string) {
	return requestEvent({
		locals: { user: { id: userId, email: 'mixed@budgetpilot.invalid', role: 'USER' } },
		url: new URL(`http://localhost${path}`)
	});
}

/** Inside the current UTC month: `/budgets` reads the wall clock and nothing pins it. */
function thisMonthDay(day: number): Date {
	const now = new Date();
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, 12));
}

function denomination(currency: string) {
	return { currency, exponent: 2 };
}

beforeAll(async () => {
	({ id: userId } = await prisma.user.create({
		data: {
			email: `mixed-currency-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	}));
	const category = await prisma.category.create({
		data: { userId, name: 'Courses', nameKey: computeNameKey('Courses') },
		select: { id: true }
	});
	for (const currency of ['EUR', 'GBP']) {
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
				date: thisMonthDay(1),
				label: `CB SUPERMARCHE ${currency}`,
				amountCents: BigInt(AMOUNT),
				type: 'expense',
				source: 'csv'
			}
		});
		await prisma.monthlyBudget.create({
			data: {
				...denomination(currency),
				userId,
				categoryName: currency === 'EUR' ? 'Courses' : 'Loisirs',
				categoryNameKey: computeNameKey(currency === 'EUR' ? 'Courses' : 'Loisirs'),
				amountCents: BigInt(50_000)
			}
		});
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
				capturedAt: thisMonthDay(1)
			}
		});
	}
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: userId } });
});

describe('#313 — no total adds two currencies; the left-out row is counted', () => {
	it('dashboard: tiles hold the EUR row only, and the page counts the GBP row', async () => {
		const data = (await dashboardLoad(event('/'))) as {
			summary: { expenseCents: number };
			leftOut: typeof GBP_LEFT_OUT;
		};
		expect(data.summary.expenseCents).toBe(AMOUNT);
		// The default period is the current month, so the budget card shows: one GBP transaction,
		// one GBP budget, and the GBP checking account the forecast's starting balance left out.
		expect(data.leftOut).toEqual({ count: 3, currencies: ['GBP'] });
	});

	it('reports: the period total holds the EUR row only, and the page counts the GBP row', async () => {
		const data = (await reportsLoad(event('/reports'))) as {
			report: { expenseCents: number };
			leftOut: typeof GBP_LEFT_OUT;
		};
		expect(data.report.expenseCents).toBe(AMOUNT);
		// The GBP transaction alone: the period view draws no checking balance (#1584).
		expect(data.leftOut).toEqual(GBP_LEFT_OUT);
	});

	it('/transactions: the list keeps both rows, the totals band holds EUR only (SQL path)', async () => {
		const data = (await transactionsLoad(event('/transactions'))) as {
			transactions: unknown[];
			filteredTotals: { expenseCents: number };
			leftOut: typeof GBP_LEFT_OUT;
		};
		expect(data.transactions).toHaveLength(2);
		expect(data.filteredTotals.expenseCents).toBe(AMOUNT);
		expect(data.leftOut).toEqual(GBP_LEFT_OUT);
	});

	// Totalled by the database, then in memory (#1904).
	it.each(['', '&qMode=regex'])('/transactions?q=…%s holds EUR only too', async (mode) => {
		const data = (await transactionsLoad(event(`/transactions?q=supermarche${mode}`))) as {
			transactions: unknown[];
			filteredTotals: { expenseCents: number };
			leftOut: typeof GBP_LEFT_OUT;
		};
		expect(data.transactions).toHaveLength(2);
		expect(data.filteredTotals.expenseCents).toBe(AMOUNT);
		expect(data.leftOut).toEqual(GBP_LEFT_OUT);
	});

	it('/budgets: spend is EUR only, the GBP budget is listed apart and the GBP row counted', async () => {
		const data = (await budgetsLoad(event('/budgets'))) as {
			budgets: Array<{ categoryName: string; spentCents: number }>;
			otherBudgets: Array<{ currency: string }>;
			leftOut: typeof GBP_LEFT_OUT;
		};
		expect(data.budgets.map((b) => [b.categoryName, b.spentCents])).toEqual([['Courses', AMOUNT]]);
		// #1478: the GBP budget is on the page in its own currency, so the notice counts the row only.
		expect(data.otherBudgets.map((b) => b.currency)).toEqual(['GBP']);
		expect(data.leftOut).toEqual({ count: 1, currencies: ['GBP'] });
	});

	it('/net-worth: the headline, breakdown and curve hold the EUR account only', async () => {
		const data = (await netWorthLoad(event('/net-worth'))) as {
			accounts: Array<{ currency: string; exponent: number; balanceCents: number; type: never }>;
			totalsCurrency: Denomination;
			leftOut: typeof GBP_LEFT_OUT;
		};
		expect(data.accounts).toHaveLength(2);
		expect(computeNetWorthTotal(data.accounts, data.totalsCurrency)).toBe(BALANCE);
		expect(computeNegativeBalanceTotal(data.accounts, data.totalsCurrency)).toBe(0);
		expect(
			buildNetWorthAssetBreakdown(data.accounts, data.totalsCurrency).reduce(
				(sum, entry) => sum + entry.totalCents,
				0
			)
		).toBe(BALANCE);
		const { points: series } = await readNetWorthSeries(userId);
		expect(series.at(-1)?.totalCents).toBe(BALANCE);
		expect(data.leftOut).toEqual(GBP_LEFT_OUT);
	});

	// Found by the contradiction pass: the bills page reads the same guarded rows, so a GBP
	// subscription leaves its list, and the page has to say so.
	it('/upcoming-bills: counts the GBP row its detection left out', async () => {
		const data = (await upcomingBillsLoad(event('/upcoming-bills'))) as {
			leftOut: typeof GBP_LEFT_OUT;
		};
		expect(data.leftOut).toEqual(GBP_LEFT_OUT);
	});

	it('forecast: the starting balance is the EUR checking account only', async () => {
		const forecast = await loadCashFlowForecast(userId, 30);
		// Today's ledger day is the anchor itself (realized and projected series meet there).
		expect(forecast.ledger.days[forecast.ledger.todayIndex].balanceCents).toBe(BALANCE);
	});

	// Found by the contradiction pass: a bank bucket in GBP linked to a EUR net worth account had its
	// GBP balance stamped as EUR on every sync, so the guard above would have counted it as EUR.
	it('bank sync never writes a GBP balance into a EUR net worth account', async () => {
		const target = await prisma.netWorthAccount.findFirstOrThrow({
			where: { userId, currency: 'EUR' },
			select: { id: true }
		});
		await recordSyncedBalance(userId, target.id, 777_00, new Date(), {
			currency: 'GBP',
			exponent: 2
		});
		const after = await prisma.netWorthAccount.findUniqueOrThrow({
			where: { id: target.id },
			select: { balanceCents: true, _count: { select: { snapshots: true } } }
		});
		expect(after.balanceCents).toBe(BALANCE);
		expect(after._count.snapshots).toBe(1);
	});

	// Found by the contradiction pass: a write over the GBP budget kept its currency, so the member's
	// EUR limit was stored as GBP. A new budget there is refused (#1561), and an edit moves it.
	it("editing a GBP budget stores the member's amount in the totals currency", async () => {
		const input = { category: 'Loisirs', limit: '300' };
		await expect(saveBudget(userId, input)).rejects.toBeInstanceOf(BudgetExistsError);
		const kept = await prisma.monthlyBudget.findFirstOrThrow({
			where: { userId, categoryNameKey: computeNameKey('Loisirs') }
		});
		await updateBudget(userId, kept.id, input);
		const budgets = await readMonthlyBudgets(userId);
		expect(budgets.map((b) => [b.categoryName, b.amountCents])).toContainEqual(['Loisirs', 30_000]);
		const stored = await prisma.monthlyBudget.findMany({
			where: { userId, categoryNameKey: computeNameKey('Loisirs') },
			select: { currency: true }
		});
		expect(stored).toEqual([{ currency: 'EUR' }]);
	});

	// Found by the contradiction pass: a EUR goal linked to a GBP account copied the GBP balance
	// into its EUR progress on every read, a stored false figure.
	it('a EUR savings goal never reads, nor stores, a GBP account balance', async () => {
		const gbp = await prisma.netWorthAccount.findFirstOrThrow({
			where: { userId, currency: 'GBP' },
			select: { id: true }
		});
		const goal = await prisma.savingsGoal.create({
			data: {
				...denomination('EUR'),
				userId,
				name: 'Vacances',
				targetAmountCents: BigInt(500_000),
				netWorthAccountId: gbp.id,
				currentAmountCents: BigInt(1_000),
				startingBalanceCents: BigInt(1_000)
			},
			select: { id: true }
		});
		const read = (await readSavingsGoals(userId)).find((g) => g.id === goal.id);
		expect(read?.currentAmountCents).toBe(1_000);
		const stored = await prisma.savingsGoal.findUniqueOrThrow({
			where: { id: goal.id },
			select: { currentAmountCents: true }
		});
		expect(stored.currentAmountCents).toBe(1_000);
	});

	// Found by the second contradiction pass: linking a goal to a GBP account copied its balance into
	// the goal's EUR amount at creation, so the read-side guard fell back to that same false figure.
	it('a goal cannot be linked to an account in another currency', async () => {
		const gbp = await prisma.netWorthAccount.findFirstOrThrow({
			where: { userId, currency: 'GBP' },
			select: { id: true }
		});
		await expect(
			createSavingsGoal(userId, {
				name: 'Voyage',
				targetAmount: '5000',
				trackingMode: 'linked',
				netWorthAccountId: gbp.id
			})
		).rejects.toMatchObject({ status: 400 });
		expect(await prisma.savingsGoal.count({ where: { userId, name: 'Voyage' } })).toBe(0);
	});
});

// Found by the second contradiction pass: the dashboard's forecast, bills widget and insights read
// up to twelve months back, so a GBP row outside the selected period was left out of them silently.
describe('#313 — the dashboard counts what every figure on it left out', () => {
	let otherUserId: string;
	afterAll(async () => {
		await prisma.user.deleteMany({ where: { id: otherUserId } });
	});

	it('counts a GBP row two months back, which only the forecast and the widgets read', async () => {
		({ id: otherUserId } = await prisma.user.create({
			data: {
				email: `mixed-lookback-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			},
			select: { id: true }
		}));
		const category = await prisma.category.create({
			data: { userId: otherUserId, name: 'Salaire', nameKey: computeNameKey('Salaire') },
			select: { id: true }
		});
		const account = await prisma.account.create({
			data: {
				...denomination('GBP'),
				userId: otherUserId,
				name: 'Compte GBP',
				nameKey: computeNameKey('Compte GBP'),
				source: 'csv'
			},
			select: { id: true }
		});
		const now = new Date();
		await prisma.transaction.create({
			data: {
				...denomination('GBP'),
				userId: otherUserId,
				accountId: account.id,
				categoryId: category.id,
				date: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 10, 12)),
				label: 'SALARY',
				amountCents: BigInt(AMOUNT),
				type: 'income',
				source: 'csv'
			}
		});
		const data = (await dashboardLoad(
			requestEvent({
				locals: { user: { id: otherUserId, email: 'lookback@budgetpilot.invalid', role: 'USER' } },
				url: new URL('http://localhost/')
			})
		)) as { leftOut: typeof GBP_LEFT_OUT };
		expect(data.leftOut).toEqual(GBP_LEFT_OUT);
	});
});
