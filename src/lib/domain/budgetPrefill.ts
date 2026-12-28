import { shiftMonth } from './budget';
import type { FlowCadence } from './forecast';

/**
 * « Fill from history » on /budgets (#1522): one proposed limit per category, from what was really
 * spent. Pure, so the page's proposal and the save's recomputation are the same function.
 */

/** Lunch Money averages 3 periods, Monarch 6; both are offered, 3 first. */
export const PREFILL_WINDOWS = [3, 6] as const;
export type PrefillWindow = (typeof PREFILL_WINDOWS)[number];
export const DEFAULT_PREFILL_WINDOW: PrefillWindow = 3;

/** A closed allow list: anything but the exact digits reads as no window. */
export function parsePrefillWindow(raw: string | null): PrefillWindow | null {
	return PREFILL_WINDOWS.find((window) => String(window) === raw) ?? null;
}

/**
 * The full months of the last `window` before `currentMonth` (`YYYY-MM`) that the member's history
 * wholly covers, newest first. A month the first transaction lands in after its 1st holds only part
 * of a month's spend, so it and everything before it are left out rather than averaged in as low.
 */
export function prefillMonths(
	currentMonth: string,
	window: number,
	firstDate: string | null
): string[] {
	if (!firstDate) return [];
	const firstFull = shiftMonth(firstDate.slice(0, 7), firstDate.endsWith('-01') ? 0 : 1);
	return Array.from({ length: window }, (_, index) => shiftMonth(currentMonth, -1 - index)).filter(
		(candidate) => candidate >= firstFull
	);
}

/** A window worth offering, with the number of months it really averages. */
export interface PrefillChoice {
	window: PrefillWindow;
	months: number;
}

/**
 * The windows to choose between (#1787). A history shorter than a window averages fewer months than
 * its name says, so each carries its real count, and one that reads the same months as a shorter
 * one is left out: choosing it would change nothing.
 */
export function prefillChoices(currentMonth: string, firstDate: string | null): PrefillChoice[] {
	return PREFILL_WINDOWS.map((window) => ({
		window,
		months: prefillMonths(currentMonth, window, firstDate).length
	})).filter((choice, index, all) => index === 0 || choice.months > all[index - 1].months);
}

const PER_MONTH: Record<FlowCadence, number> = {
	weekly: 52 / 12,
	biweekly: 26 / 12,
	monthly: 1,
	quarterly: 1 / 3,
	yearly: 1 / 12
};

/** One payment's amount, spread over a month at its cadence: a yearly 120 is 10 a month. */
export function monthlyEquivalentCents(amountCents: number, cadence: FlowCadence): number {
	return Math.round(amountCents * PER_MONTH[cadence]);
}

export interface ProposeBudgetInput {
	/** This category's expense spend in each covered month (`prefillMonths`), in the base. */
	monthlySpendCents: readonly number[];
	/** Its live recurring and declared payments, as a monthly amount. */
	recurringCents: number;
	exponent: number;
	/** The manual form's own ceiling: above it the proposal is refused, never clamped. */
	ceilingCents: number;
}

export type BudgetProposalSource = 'average' | 'recurring';

/** One row of the proposal, as the server reads it and the page shows it. */
export interface BudgetProposal {
	categoryName: string;
	/** The limit the category holds now, in the base; null when it has none. */
	currentCents: number | null;
	/** The current budget carries its unspent balance: a new limit restarts that carry (#1456). */
	carries: boolean;
	proposedCents: number;
	source: BudgetProposalSource;
}

/**
 * The larger of the average and the recurring amount, rounded UP to a whole unit. Comparables
 * pick one method per category (Lunch Money, Actual); one action fills every category here, and
 * recurring payments are a floor that an average under-weights when they started recently.
 */
export function proposeBudgetCents(
	input: ProposeBudgetInput
): { proposedCents: number; source: BudgetProposalSource } | null {
	const total = input.monthlySpendCents.reduce((sum, cents) => sum + cents, 0);
	const months = input.monthlySpendCents.length;
	const averageCents = months > 0 ? total / months : 0;
	const source: BudgetProposalSource =
		input.recurringCents > averageCents ? 'recurring' : 'average';
	const unit = 10 ** input.exponent;
	const proposedCents = Math.ceil(Math.max(averageCents, input.recurringCents) / unit) * unit;
	if (proposedCents <= 0 || proposedCents > input.ceilingCents) return null;
	return { proposedCents, source };
}
