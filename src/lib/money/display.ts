import * as budget from '$lib/domain/budget';
import {
	DEFAULT_DENOMINATION,
	formatMoneyToParts,
	formatMoney as formatMoneyShown,
	money,
	toMajorUnitNumber,
	type Denomination,
	type FormatMoneyOptions,
	type Money
} from '$lib/domain/money';
import { shownPrice, type Holding } from '$lib/domain/positions';
import { roundRangeOutward } from '$lib/domain/forecastRange';
import * as goal from '$lib/domain/savingsGoal';
import * as bills from '$lib/domain/upcomingBills';
import { getLocale } from '$lib/paraglide/runtime';
import { amountsHidden } from './amountsHidden.svelte';

/**
 * THE DOOR EVERY AMOUNT ON A SCREEN GOES THROUGH (#1826). The formatters of `$lib/domain` with the
 * same names and arguments, which write dots once the member hides the amounts. Files, the API and
 * the log keep the domain's own: only a component imports this, and ESLint refuses it the others.
 *
 * Always four dots, never one per digit: the length alone would give the size away. The sign stays,
 * since the screen already tells a rise from a fall by its color, which may not be the only cue.
 * The fonts have no U+25CF of their own: scripts/fonts/build.py draws it.
 */
export const HIDDEN_AMOUNT = '●●●●';

export function formatMoney(amount: Money, options: FormatMoneyOptions): string {
	if (!amountsHidden()) return formatMoneyShown(amount, options);
	const sign = formatMoneyToParts(amount, options).find(
		({ type }) => type === 'minusSign' || type === 'plusSign'
	);
	return `${sign?.value ?? ''}${HIDDEN_AMOUNT}`;
}

export function formatCents(
	amountCents: number,
	locale: string = getLocale(),
	denomination: Denomination = DEFAULT_DENOMINATION,
	signDisplay: Intl.NumberFormatOptions['signDisplay'] = 'auto'
): string {
	return formatMoney(money(amountCents, denomination.currency, denomination.exponent), {
		locale,
		signDisplay
	});
}

/** « +11,1 % » of what it is counted from, or null from zero, where no percentage exists. */
export function formatChangePercent(change: number, from: number): string | null {
	if (from === 0) return null;
	return new Intl.NumberFormat(getLocale(), {
		style: 'percent',
		signDisplay: 'exceptZero',
		minimumFractionDigits: 1,
		maximumFractionDigits: 1
	}).format(change / Math.abs(from));
}

/** « +1 058,50 € (+11,1 %) »: a change, and its share of what it is counted from. */
export function formatChange(change: number, from: number, denomination: Denomination): string {
	const amount = formatCents(change, getLocale(), denomination, 'exceptZero');
	const percent = formatChangePercent(change, from);
	return percent === null ? amount : `${amount} (${percent})`;
}

/** « 210 × 31,84 € » (#1460), every decimal kept: a coin can be a hundred-millionth of one. */
export function formatHolding(holding: Holding, account: Denomination): string {
	if (amountsHidden()) return HIDDEN_AMOUNT;
	const exact = (decimal: string, options: Intl.NumberFormatOptions = {}) =>
		new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 18, ...options }).format(
			decimal as `${number}`
		);
	const { price, denomination } = shownPrice(holding, account);
	const each = exact(price, {
		style: 'currency',
		currency: denomination.currency,
		minimumFractionDigits: denomination.exponent
	});
	return `${exact(holding.quantity)} × ${each}`;
}

const DATE_CELL = /^\d{1,4}([.-])\d{1,2}\1\d{1,4}$/;
const NOT_IN_AN_AMOUNT = /[^\d\s.,'’()+\-\u2212\p{Sc}]/u;

function canBeAmount(cell: string): boolean {
	const figure = cell.replace(/[A-Z]{3}$/, '');
	return /\d/.test(figure) && !NOT_IN_AN_AMOUNT.test(figure) && !DATE_CELL.test(cell);
}

/** A refused row as the server joins it, its cells between bars: the ones that can be an amount. */
export function formatRowPreview(preview: string): string {
	if (!amountsHidden()) return preview;
	return preview
		.split(' | ')
		.map((cell) => (canBeAmount(cell) ? HIDDEN_AMOUNT : cell))
		.join(' | ');
}

/** For a sentence read aloud: the currency by its name, « 20.00 euros » (#1451). */
export function formatSpokenCents(cents: number, denomination: Denomination): string {
	if (amountsHidden()) return HIDDEN_AMOUNT;
	const { currency, exponent } = denomination;
	return new Intl.NumberFormat(getLocale(), {
		style: 'currency',
		currency,
		currencyDisplay: 'name',
		minimumFractionDigits: exponent,
		maximumFractionDigits: exponent
	}).format(toMajorUnitNumber(money(cents, currency, exponent)));
}

export function formatBudgetDelta(
	spentCents: number,
	limitCents: number,
	denomination?: Denomination
): budget.BudgetDelta {
	return budget.formatBudgetDelta(spentCents, limitCents, denomination, formatCents);
}

export function formatGoalDelta(
	status: goal.SavingsGoalStatus,
	remainingCents: number,
	denomination?: Denomination
): goal.GoalDelta {
	return goal.formatGoalDelta(status, remainingCents, denomination, formatCents);
}

export function formatAmountRangeBounds(
	minMagnitudeCents: number,
	maxMagnitudeCents: number,
	sign: string,
	locale: string,
	denomination?: Denomination
): { min: string; max: string } {
	if (amountsHidden()) return { min: `${sign}${HIDDEN_AMOUNT}`, max: `${sign}${HIDDEN_AMOUNT}` };
	return bills.formatAmountRangeBounds(
		minMagnitudeCents,
		maxMagnitudeCents,
		sign,
		locale,
		denomination
	);
}

export function formatBalanceRange(
	lowCents: number,
	highCents: number,
	locale: string,
	denomination: Denomination = DEFAULT_DENOMINATION
): { min: string; max: string } {
	if (!amountsHidden()) {
		return bills.formatBalanceRange(lowCents, highCents, locale, denomination);
	}
	const [low, high] = roundRangeOutward(lowCents, highCents, denomination.exponent);
	return {
		min: formatCents(low, locale, denomination),
		max: formatCents(high, locale, denomination)
	};
}
