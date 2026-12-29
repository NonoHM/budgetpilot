import type { CategoryBudgetSummary } from '$lib/domain/budget';
import { applyKindSign, type Transaction } from '$lib/domain/transaction';
import { countedInIncomeAndExpense, type CategoryAllocation } from '$lib/domain/allocation';
import { readDashboardData, getCurrentMonth } from '$lib/server/budget/dashboard';
import { shiftMonth, summarizeBudgetAllocations } from '$lib/domain/budget';
import { countUncategorizedTransactions } from '$lib/server/transactions/nature';
import {
	loadChangedRecurringCharge,
	type ChangedRecurringChargeView
} from '$lib/server/upcoming-bills/service';

const MAX_ALERTS = 2;
// #1021: over budget, then a changed recurring charge, then unusual spending; three at most.
const MAX_MONEY_LINES = 3;
const MAX_ALERT_EXPENSES = 3;
const HISTORY_MONTHS = 3;

/** First day of the oldest month `loadDashboardInsights` reads (#313: the dashboard counts the
 *  rows it left out over this window). Same UTC month basis as `getCurrentMonth`. */
export function insightsWindowStart(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - HISTORY_MONTHS, 1));
}

/** Exclusive end of that window: the first day of the month after the current one. */
export function insightsWindowEnd(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
const UNUSUAL_INCREASE_THRESHOLD = 0.3;
const UNUSUAL_MIN_CURRENT_CENTS = 2000;

export interface BudgetAlertExpense {
	label: string;
	date: string;
	amountCents: number;
}

export interface BudgetAlert {
	category: string;
	status: 'over_budget' | 'near_limit';
	spentCents: number;
	limitCents: number;
	remainingCents: number;
	remainingDays: number | null;
	dailyPaceCents: number | null;
	topExpenses: BudgetAlertExpense[];
}

export interface UnusualSpendingInsight {
	category: string;
	currentCents: number;
	/** The median month of the last `baselineMonths`, all of which had spending (#1021). */
	baselineCents: number;
	baselineMonths: number;
	increasePercentage: number;
}

export interface DashboardInsights {
	alerts: BudgetAlert[];
	alertOverflowCount: number;
	unusualSpending: UnusualSpendingInsight | null;
	changedCharge: ChangedRecurringChargeView | null;
	uncategorizedCount: number;
}

/** Keeps at most three money lines, dropping from the end of the order; the count to classify is
 *  not a money line. */
export function limitMoneyLines(
	alertCount: number,
	changedCharge: ChangedRecurringChargeView | null,
	unusualSpending: UnusualSpendingInsight | null
): {
	changedCharge: ChangedRecurringChargeView | null;
	unusualSpending: UnusualSpendingInsight | null;
} {
	const keptChange = alertCount < MAX_MONEY_LINES ? changedCharge : null;
	const used = alertCount + (keptChange ? 1 : 0);
	return {
		changedCharge: keptChange,
		unusualSpending: used < MAX_MONEY_LINES ? unusualSpending : null
	};
}

export function rankAlertedBudgets(
	categorySummaries: CategoryBudgetSummary[]
): CategoryBudgetSummary[] {
	return categorySummaries
		.filter((summary) => summary.status !== 'ok')
		.sort((a, b) => {
			if (a.status !== b.status) return a.status === 'over_budget' ? -1 : 1;
			if (a.status === 'over_budget') return a.remainingCents - b.remainingCents;
			return b.usagePercentage - a.usagePercentage;
		});
}

/**
 * Ranks the biggest contributors to a flagged budget: SELECTED BY ALLOCATION, DISPLAYED BY PARENT.
 *
 * The amount is what the category actually received; the label and date come from the transaction
 * it came out of. Showing the parent's whole 80 € under "Maison" when only 20 € was Maison is a
 * false figure on the very screen that exists to explain an overrun — but showing a bare amount
 * with no label would be useless, so the two views are read together here, deliberately.
 *
 * Parts of ONE transaction landing in the same category are summed back into one row before
 * ranking. Two parts in one category is legal, and listing the same purchase twice would read as
 * two purchases: the double-count moved from the total into the list.
 */
function rankCategoryContributors(
	allocations: CategoryAllocation[],
	labelsByTransactionId: Map<string, string>,
	category: string
): BudgetAlertExpense[] {
	const perTransaction = new Map<string, { date: string; amountCents: number }>();
	for (const allocation of allocations) {
		if (allocation.category !== category || allocation.kind !== 'expense') continue;
		const current = perTransaction.get(allocation.transactionId);
		perTransaction.set(allocation.transactionId, {
			date: allocation.date,
			amountCents:
				(current?.amountCents ?? 0) + applyKindSign(allocation.amountCents, allocation.kind)
		});
	}

	return [...perTransaction.entries()]
		.map(([transactionId, entry]) => ({
			label: labelsByTransactionId.get(transactionId) ?? '',
			date: entry.date,
			amountCents: entry.amountCents
		}))
		.sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents))
		.slice(0, MAX_ALERT_EXPENSES);
}

export function computeBudgetAlerts(
	categorySummaries: CategoryBudgetSummary[],
	allocationsThisMonth: CategoryAllocation[],
	transactionsThisMonth: Transaction[],
	remainingDays: number
): { alerts: BudgetAlert[]; overflowCount: number } {
	const ranked = rankAlertedBudgets(categorySummaries);
	const shown = ranked.slice(0, MAX_ALERTS);
	const labelsByTransactionId = new Map(
		transactionsThisMonth.map((transaction) => [transaction.id, transaction.label])
	);

	const alerts = shown.map((summary) => {
		const topExpenses = rankCategoryContributors(
			allocationsThisMonth,
			labelsByTransactionId,
			summary.category
		);

		const effectiveRemainingDays = remainingDays > 0 ? remainingDays : null;
		const dailyPaceCents =
			summary.status === 'near_limit' && effectiveRemainingDays
				? Math.round(summary.remainingCents / effectiveRemainingDays)
				: null;

		return {
			category: summary.category,
			status: summary.status as 'over_budget' | 'near_limit',
			spentCents: summary.spentCents,
			limitCents: summary.limitCents,
			remainingCents: summary.remainingCents,
			remainingDays: effectiveRemainingDays,
			dailyPaceCents,
			topExpenses
		};
	});

	return { alerts, overflowCount: Math.max(0, ranked.length - MAX_ALERTS) };
}

export function computeUnusualSpendingInsight(
	currentSpendByCategory: Map<string, number>,
	historicalMonthSpends: Map<string, number>[]
): UnusualSpendingInsight | null {
	// Every month of the window must have data, so the sentence « vs your last N months » is true;
	// the median, not the mean, so one spike month or one empty month cannot move the baseline.
	if (historicalMonthSpends.length !== HISTORY_MONTHS) return null;
	if (historicalMonthSpends.some((month) => month.size === 0)) return null;

	let best: UnusualSpendingInsight | null = null;

	for (const [category, currentCents] of currentSpendByCategory) {
		if (currentCents < UNUSUAL_MIN_CURRENT_CENTS) continue;

		// shortcut: middle element is the median only for an odd HISTORY_MONTHS; average the two
		// middle ones if the window ever becomes even.
		const baselineCents = historicalMonthSpends
			.map((month) => month.get(category) ?? 0)
			.sort((a, b) => a - b)[(HISTORY_MONTHS - 1) / 2];
		if (baselineCents <= 0) continue;

		const increasePercentage = ((currentCents - baselineCents) / baselineCents) * 100;
		if (increasePercentage < UNUSUAL_INCREASE_THRESHOLD * 100) continue;

		if (!best || increasePercentage > best.increasePercentage) {
			best = {
				category,
				currentCents,
				baselineCents,
				baselineMonths: HISTORY_MONTHS,
				increasePercentage
			};
		}
	}

	return best;
}

export function getRemainingDaysInMonth(month: string): number {
	// UTC throughout, to stay consistent with getCurrentMonth(), which is what the `month` argument
	// comes from at the only call site. The two must share a basis or they disagree about which
	// month is current: with getCurrentMonth() on UTC and this on local time, at 2026-08-31 23:30
	// UTC on a UTC+2 host the caller asks for August while this function sees September, answers 0,
	// and the pace insight disappears from a month that has thirty-one days left.
	//
	// Inclusive of today, unlike domain/forecast.ts's getRemainingDaysInMonthUtc, which counts the
	// days STILL TO COME. The two answer different questions and are deliberately not merged: this
	// one paces a budget across the days it can still be spent on, so the day in progress counts.
	const [year, monthNumber] = month.split('-').map(Number);
	const now = new Date();
	const isCurrentMonth = now.getUTCFullYear() === year && now.getUTCMonth() + 1 === monthNumber;
	if (!isCurrentMonth) return 0;

	const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
	return daysInMonth - now.getUTCDate() + 1;
}

// Excludes transfer/investment: these natures don't feed budgets/insights unless an
// explicit budget targets them (see CLAUDE.md) — no explicit budget context here.
//
// Over allocations, so a split purchase's grocery part counts under groceries. With OD-4 the
// exclusion is now per part too: the transfer half of a mixed purchase drops out while its
// spending half stays, which is the pair of answers a per-transaction read could not give.
//
// A linked transfer leg leaves too (#212), whatever its nature: no budget names this read, so the
// budget rule that keeps counting a linked leg does not apply, and a leg whose category maps to
// nothing resolves to `spending` and would otherwise flag its category as unusual.
export function spendByEffectiveCategory(allocations: CategoryAllocation[]): Map<string, number> {
	const spend = new Map<string, number>();
	for (const allocation of countedInIncomeAndExpense(allocations)) {
		if (allocation.kind !== 'expense') continue;
		if (allocation.nature === 'transfer' || allocation.nature === 'investment') continue;
		spend.set(
			allocation.category,
			(spend.get(allocation.category) ?? 0) + Math.abs(allocation.amountCents)
		);
	}
	return spend;
}

export async function loadDashboardInsights(userId: string): Promise<DashboardInsights> {
	const currentMonth = getCurrentMonth();
	const historyMonths = Array.from({ length: HISTORY_MONTHS }, (_, index) =>
		shiftMonth(currentMonth, -(index + 1))
	);

	const [currentMonthData, historyData, uncategorizedCount, changedCharge] = await Promise.all([
		readDashboardData(userId, currentMonth, { withCarry: true }),
		Promise.all(historyMonths.map((month) => readDashboardData(userId, month))),
		countUncategorizedTransactions(userId),
		loadChangedRecurringCharge(userId)
	]);

	const summary = summarizeBudgetAllocations(
		currentMonthData.allocations,
		currentMonthData.budgets,
		currentMonth
	);
	const remainingDays = getRemainingDaysInMonth(currentMonth);
	const { alerts, overflowCount } = computeBudgetAlerts(
		summary.categorySummaries,
		currentMonthData.allocations,
		currentMonthData.transactions,
		remainingDays
	);

	const currentSpendByCategory = spendByEffectiveCategory(currentMonthData.allocations);
	const historicalMonthSpends = historyData.map((data) =>
		spendByEffectiveCategory(data.allocations)
	);
	const moneyLines = limitMoneyLines(
		alerts.length,
		changedCharge,
		// #1453: compared only when no month left a row out for want of a rate; a rate present this
		// month and absent before would read as unusual spending.
		[currentMonthData, ...historyData].some((data) => data.coverage.leftOut.count > 0)
			? null
			: computeUnusualSpendingInsight(currentSpendByCategory, historicalMonthSpends)
	);

	return {
		alerts,
		alertOverflowCount: overflowCount,
		...moneyLines,
		uncategorizedCount
	};
}
