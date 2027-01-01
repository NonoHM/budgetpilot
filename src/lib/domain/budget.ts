import { countedInIncomeAndExpense, type CategoryAllocation } from './allocation';
import { normalizeForMatch } from './normalize';
import { formatMoney, money, DEFAULT_DENOMINATION, type Denomination } from './money';
import { getLocale } from '$lib/paraglide/runtime';
import * as m from '$lib/paraglide/messages';

export interface CategoryBudget {
	category: string;
	limitCents: number;
	/** Unspent balance carried in from earlier months (#1456), 0 or absent when the box is off. */
	carriedCents?: number;
}

export interface CategoryBudgetSummary {
	category: string;
	/** What the member may spend this month: their ceiling plus `carriedCents`. */
	limitCents: number;
	carriedCents: number;
	spentCents: number;
	remainingCents: number;
	usagePercentage: number;
	status: 'ok' | 'near_limit' | 'over_budget';
	isOverBudget: boolean;
}

export interface MonthlyBudgetSummary {
	month: string;
	incomeCents: number;
	expenseCents: number;
	balanceCents: number;
	categorySummaries: CategoryBudgetSummary[];
}

export function summarizeMonthlyBudget(
	allocations: CategoryAllocation[],
	budgets: CategoryBudget[],
	month: string
): MonthlyBudgetSummary {
	return summarizeBudgetAllocations(
		allocations.filter((allocation) => allocation.date.startsWith(`${month}-`)),
		budgets,
		month
	);
}

/**
 * The budget summary, over ALLOCATIONS only — it asks nothing an allocation cannot answer.
 *
 * Renamed from `summarizeBudgetTransactions` rather than merely retyped, so that every call site
 * has to be looked at rather than silently keeping a name that now describes the wrong view. A
 * budget is a claim about where money went; attributing a split purchase entirely to its parent
 * category is the exact figure this function must not produce.
 *
 * `incomeCents` / `expenseCents` are unchanged in value: every allocation carries its transaction's
 * kind, so summing them per kind equals summing the transactions per kind.
 *
 * The two totals leave confirmed transfer legs out (`countedInIncomeAndExpense`, #212); the
 * per-category spend below does not, because an explicit budget counts every expense in its
 * category and /budgets reads the same rule, so the two budget figures keep agreeing.
 */
export function summarizeBudgetAllocations(
	allocations: CategoryAllocation[],
	budgets: CategoryBudget[],
	period: string
): MonthlyBudgetSummary {
	const counted = countedInIncomeAndExpense(allocations);
	const incomeCents = counted
		.filter((allocation) => allocation.kind === 'income')
		.reduce((total, allocation) => total + Math.abs(allocation.amountCents), 0);
	const expenseCents = counted
		.filter((allocation) => allocation.kind === 'expense')
		.reduce((total, allocation) => total + Math.abs(allocation.amountCents), 0);
	// Spend is accumulated per folded category name, not per raw one: "Courses" and
	// "courses" are one category everywhere else in the app, so they have to be one line in
	// the budget too. See domain/normalize.ts.
	const spentByCategory = new Map<string, number>();
	const budgetCategories = new Set(budgets.map((budget) => normalizeForMatch(budget.category)));
	for (const allocation of allocations) {
		if (!shouldCountAllocationForBudget(allocation, budgetCategories)) continue;
		const key = normalizeForMatch(allocation.category);
		spentByCategory.set(key, (spentByCategory.get(key) ?? 0) + Math.abs(allocation.amountCents));
	}

	const categorySummaries = budgets.map((budget) => {
		const spentCents = spentByCategory.get(normalizeForMatch(budget.category)) ?? 0;
		const carriedCents = budget.carriedCents ?? 0;
		const limitCents = budget.limitCents + carriedCents;
		const remainingCents = limitCents - spentCents;
		const status = budgetStatus(spentCents, limitCents);

		return {
			category: budget.category,
			limitCents,
			carriedCents,
			spentCents,
			remainingCents,
			usagePercentage: limitCents > 0 ? Math.round((spentCents / limitCents) * 100) : 0,
			status,
			isOverBudget: remainingCents < 0
		};
	});

	return {
		month: period,
		incomeCents,
		expenseCents,
		balanceCents: incomeCents - expenseCents,
		categorySummaries
	};
}

/**
 * The unspent balance a ticked budget carries into `month` (#1456), from stored rows only.
 *
 * Every month from `carryFromMonth` (the month the box was ticked) up to the one before `month`
 * leaves `limit + carry - spent`, floored at zero: an overspend is never carried and never eats
 * a later month's own ceiling. The month the box was ticked receives nothing. The current limit
 * stands for every past month, because limits are not versioned.
 */
export function carriedCents(
	limitCents: number,
	carryFromMonth: string | null,
	month: string,
	spentIn: (month: string) => number
): number {
	let carry = 0;
	if (!carryFromMonth) return carry;
	// Walked as a month count, not through Date: a restored start may sit centuries back, and this
	// runs per budget on every budget read.
	for (let index = monthIndex(carryFromMonth); index < monthIndex(month); index++) {
		const key = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
		carry = Math.max(0, limitCents + carry - spentIn(key));
	}
	return carry;
}

function monthIndex(month: string): number {
	const [year, monthNumber] = month.split('-').map(Number);
	return year * 12 + monthNumber - 1;
}

/** `YYYY-MM` shifted by `offset` months, in UTC like every month key here. */
export function shiftMonth(month: string, offset: number): string {
	const [year, monthNumber] = month.split('-').map(Number);
	return new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7);
}

/**
 * `budgetCategories` holds folded names (see the call site), so the lookup folds too.
 *
 * The old transaction-shaped version ended `|| !transaction.nature`, treating an unresolved nature
 * as spending. An allocation's `nature` is required, so that clause has no counterpart and none is
 * needed: every boundary resolves a nature before building one, and an expense with no mapping
 * resolves to 'spending' — the same answer the fallback gave, reached by the rule rather than by
 * the absence of one.
 */
function shouldCountAllocationForBudget(
	allocation: CategoryAllocation,
	budgetCategories: Set<string>
): boolean {
	if (allocation.kind !== 'expense') return false;
	if (budgetCategories.has(normalizeForMatch(allocation.category))) return true;

	return allocation.nature === 'spending' || allocation.nature === 'fee';
}

export type BudgetDeltaTone = 'positive' | 'warning' | 'danger';

export interface BudgetDelta {
	status: CategoryBudgetSummary['status'];
	tone: BudgetDeltaTone;
	text: string;
}

/** Where a budget stands: over its limit, at 80 % of it or more, or under. */
export function budgetStatus(
	spentCents: number,
	limitCents: number
): CategoryBudgetSummary['status'] {
	if (spentCents > limitCents) return 'over_budget';
	return spentCents >= limitCents * 0.8 ? 'near_limit' : 'ok';
}

const URGENCY = { over_budget: 0, near_limit: 1, ok: 2 };

/** The budgets that need a look first, each group in the order it came. */
export function byUrgency<T extends { spentCents: number; availableCents: number }>(
	budgets: T[]
): T[] {
	const rank = (budget: T) => URGENCY[budgetStatus(budget.spentCents, budget.availableCents)];
	return budgets.toSorted((a, b) => rank(a) - rank(b));
}

export function formatBudgetDelta(
	spentCents: number,
	limitCents: number,
	denomination: Denomination = DEFAULT_DENOMINATION,
	/** A screen passes its own (`$lib/money/display`), which can hide the amount (#1826). */
	format: typeof formatCents = formatCents
): BudgetDelta {
	const remainingCents = limitCents - spentCents;
	const status = budgetStatus(spentCents, limitCents);
	const tone: BudgetDeltaTone =
		status === 'over_budget' ? 'danger' : status === 'near_limit' ? 'warning' : 'positive';
	const text =
		remainingCents < 0
			? m.budget_delta_over({ amount: format(-remainingCents, undefined, denomination) })
			: isUsedUp(spentCents, limitCents)
				? m.budget_delta_used_up()
				: m.budget_delta_remaining({ amount: format(remainingCents, undefined, denomination) });

	return { status, tone, text };
}

/** Spent to the last cent: nothing left, and not over (#1789). */
export function isUsedUp(spentCents: number, limitCents: number): boolean {
	return limitCents > 0 && spentCents === limitCents;
}

export function formatSpentOfLimit(
	spentCents: number,
	limitCents: number,
	denomination: Denomination = DEFAULT_DENOMINATION
): string {
	return `${formatCents(spentCents, undefined, denomination)} / ${formatCents(limitCents, undefined, denomination)}`;
}

export function formatCents(
	amountCents: number,
	locale = getLocale(),
	denomination: Denomination = DEFAULT_DENOMINATION,
	/**
	 * Passed straight to `Intl.NumberFormat`. Default `'auto'` is the existing behaviour: a minus on
	 * negatives, nothing on positives.
	 *
	 * `'exceptZero'` exists for the transactions summary band, where the design shows both figures
	 * signed ("Dépenses -3 418,90 €   Revenus +4 260,00 €"). Concatenating a "+" instead would put
	 * one sign in the app's hands and the other in Intl's, and Intl decides both the glyph and which
	 * side of the number it goes on per locale. (Measured, because it is easy to assume otherwise:
	 * `fr` emits U+002D here, not the typographic U+2212 — so "which glyph" is not a thing to guess
	 * at in either direction.)
	 */
	signDisplay: Intl.NumberFormatOptions['signDisplay'] = 'auto'
): string {
	return formatMoney(money(amountCents, denomination.currency, denomination.exponent), {
		locale,
		signDisplay
	});
}
