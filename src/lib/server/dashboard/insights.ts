import type { CategoryBudgetSummary } from '$lib/domain/budget';
import { countedInIncomeAndExpense, type CategoryAllocation } from '$lib/domain/allocation';
import { readDashboardData, getCurrentMonth } from '$lib/server/budget/dashboard';
import { shiftMonth, summarizeBudgetAllocations } from '$lib/domain/budget';
import { DEFAULT_UNUSUAL_FROM_CENTS, DEFAULT_UNUSUAL_PERCENT } from '$lib/domain/alerts';
import { readAlertSettings } from '$lib/server/alerts/settings';
import { convertRows, utcDay } from '$lib/server/money/conversion';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { countUncategorizedTransactions } from '$lib/server/transactions/nature';
import { loadChangedRecurringCharge } from '$lib/server/upcoming-bills/service';
import type {
	BudgetTodo,
	ChangedChargeTodo,
	ClassifyTodo,
	UnusualSpendingTodo
} from '$lib/domain/todo';

const HISTORY_MONTHS = 3;

/** First day of the oldest month `loadSpendingTodos` reads (#313: the dashboard counts the
 *  rows it left out over this window). Same UTC month basis as `getCurrentMonth`. */
export function insightsWindowStart(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - HISTORY_MONTHS, 1));
}

/** Exclusive end of that window: the first day of the month after the current one. */
export function insightsWindowEnd(now: Date): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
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

export function budgetTodos(
	categorySummaries: CategoryBudgetSummary[],
	remainingDays: number
): BudgetTodo[] {
	return rankAlertedBudgets(categorySummaries).flatMap(
		({ category, status, spentCents, limitCents }) =>
			status === 'ok'
				? []
				: { kind: 'budget' as const, category, status, spentCents, limitCents, remainingDays }
	);
}

export function computeUnusualSpendingInsight(
	currentSpendByCategory: Map<string, number>,
	historicalMonthSpends: Map<string, number>[],
	/** Categories the list already names for their budget: one line each (#1518). */
	alreadyListed: ReadonlySet<string> = new Set(),
	/** The member's own (#1739), `fromCents` in the unit of the spending. */
	{ percent, fromCents }: { percent: number; fromCents: number } = {
		percent: DEFAULT_UNUSUAL_PERCENT,
		fromCents: DEFAULT_UNUSUAL_FROM_CENTS
	}
): UnusualSpendingTodo | null {
	// Every month of the window must have data, so the sentence « vs your last N months » is true;
	// the median, not the mean, so one spike month or one empty month cannot move the baseline.
	if (historicalMonthSpends.length !== HISTORY_MONTHS) return null;
	if (historicalMonthSpends.some((month) => month.size === 0)) return null;

	let best: UnusualSpendingTodo | null = null;

	for (const [category, currentCents] of currentSpendByCategory) {
		if (currentCents < fromCents || alreadyListed.has(category)) continue;

		// shortcut: middle element is the median only for an odd HISTORY_MONTHS; average the two
		// middle ones if the window ever becomes even.
		const baselineCents = historicalMonthSpends
			.map((month) => month.get(category) ?? 0)
			.sort((a, b) => a - b)[(HISTORY_MONTHS - 1) / 2];
		if (baselineCents <= 0) continue;

		const increasePercentage = ((currentCents - baselineCents) / baselineCents) * 100;
		if (increasePercentage < percent) continue;

		if (!best || increasePercentage > best.increasePercentage) {
			best = {
				kind: 'unusual-spending',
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

/**
 * The member's thresholds with the amount in the currency of their totals, or null while the line is
 * off. The default is in that currency already. Null too when a chosen amount has no exchange rate: as for a low balance, no line beats a wrong one.
 */
async function readUnusualThreshold(
	userId: string
): Promise<{ percent: number; fromCents: number } | null> {
	const { unusualPercent, unusualFromCents, denomination } = await readAlertSettings(userId);
	if (unusualPercent === null) return null;
	if (unusualFromCents === null)
		return { percent: unusualPercent, fromCents: DEFAULT_UNUSUAL_FROM_CENTS };
	const { rows } = await convertRows(
		userId,
		[{ ...denomination, date: utcDay(new Date()), amountCents: unusualFromCents }],
		await totalsCurrency(userId)
	);
	return rows[0] ? { percent: unusualPercent, fromCents: rows[0].amountCents } : null;
}

/** What the member's own spending asks of them. The two alerts of the list come from `todo.ts`. */
export async function loadSpendingTodos(
	userId: string
): Promise<(BudgetTodo | ChangedChargeTodo | UnusualSpendingTodo | ClassifyTodo)[]> {
	const currentMonth = getCurrentMonth();
	const historyMonths = Array.from({ length: HISTORY_MONTHS }, (_, index) =>
		shiftMonth(currentMonth, -(index + 1))
	);

	const threshold = await readUnusualThreshold(userId);
	const [currentMonthData, historyData, uncategorizedCount, changedCharge] = await Promise.all([
		readDashboardData(userId, currentMonth, { withCarry: true }),
		// Only the comparison reads them.
		threshold ? Promise.all(historyMonths.map((month) => readDashboardData(userId, month))) : [],
		countUncategorizedTransactions(userId),
		loadChangedRecurringCharge(userId)
	]);

	const summary = summarizeBudgetAllocations(
		currentMonthData.allocations,
		currentMonthData.budgets,
		currentMonth
	);
	const budgets = budgetTodos(summary.categorySummaries, getRemainingDaysInMonth(currentMonth));

	// #1453: compared only when no month left a row out for want of a rate; a rate present this
	// month and absent before would read as unusual spending.
	const unusualSpending =
		!threshold || [currentMonthData, ...historyData].some((data) => data.coverage.leftOut.count > 0)
			? null
			: computeUnusualSpendingInsight(
					spendByEffectiveCategory(currentMonthData.allocations),
					historyData.map((data) => spendByEffectiveCategory(data.allocations)),
					new Set(budgets.map(({ category }) => category)),
					threshold
				);

	return [
		...budgets,
		...(changedCharge ? [{ kind: 'changed-charge' as const, ...changedCharge }] : []),
		...(unusualSpending ? [unusualSpending] : []),
		...(uncategorizedCount > 0 ? [{ kind: 'classify' as const, count: uncategorizedCount }] : [])
	];
}
