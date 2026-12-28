import { describe, expect, it } from 'vitest';
import {
	monthlyEquivalentCents,
	parsePrefillWindow,
	prefillChoices,
	prefillMonths,
	proposeBudgetCents
} from './budgetPrefill';

describe('parsePrefillWindow', () => {
	it('reads the two offered windows and nothing else', () => {
		expect(parsePrefillWindow('3')).toBe(3);
		expect(parsePrefillWindow('6')).toBe(6);
		for (const raw of [null, '', '4', '12', '03', '3 ', 'x', '-3']) {
			expect(parsePrefillWindow(raw)).toBeNull();
		}
	});
});

describe('prefillMonths', () => {
	it('lists the full months before the current one, newest first, across a year', () => {
		expect(prefillMonths('2026-02', 3, '2020-01-15')).toEqual(['2026-01', '2025-12', '2025-11']);
	});

	it('drops a month the history only partly covers, and every month before it', () => {
		// History from the 25th: that month holds a week of spend and would drag the average down.
		expect(prefillMonths('2026-02', 6, '2025-11-25')).toEqual(['2026-01', '2025-12']);
		// From the 1st, the month is whole.
		expect(prefillMonths('2026-02', 6, '2025-11-01')).toEqual(['2026-01', '2025-12', '2025-11']);
		expect(prefillMonths('2026-02', 3, null)).toEqual([]);
		expect(prefillMonths('2026-02', 3, '2026-02-01')).toEqual([]);
	});
});

// #1787: « 3 months » and « 6 months » over the same single month, and « 6 months » over four.
describe('prefillChoices', () => {
	it('offers one choice while a longer window reads the same months', () => {
		// From 2 October, read in December: November alone, whichever window is asked.
		expect(prefillChoices('2026-12', '2026-10-02')).toEqual([{ window: 3, months: 1 }]);
		// Three full months exactly: still nothing more for the longer window to read.
		expect(prefillChoices('2026-12', '2026-09-01')).toEqual([{ window: 3, months: 3 }]);
		expect(prefillChoices('2026-12', null)).toEqual([{ window: 3, months: 0 }]);
	});

	it('offers both once they differ, each with the months it really reads', () => {
		expect(prefillChoices('2026-12', '2026-08-01')).toEqual([
			{ window: 3, months: 3 },
			{ window: 6, months: 4 }
		]);
		expect(prefillChoices('2026-12', '2020-01-15')).toEqual([
			{ window: 3, months: 3 },
			{ window: 6, months: 6 }
		]);
	});
});

describe('monthlyEquivalentCents', () => {
	// One case per cadence: each separates its own factor from the monthly default.
	it.each([
		['weekly', 1_200, 5_200],
		['biweekly', 1_200, 2_600],
		['monthly', 1_200, 1_200],
		['quarterly', 1_200, 400],
		['yearly', 1_200, 100]
	] as const)('%s %i a time is %i a month', (cadence, cents, expected) => {
		expect(monthlyEquivalentCents(cents, cadence)).toBe(expected);
	});
});

const EUR = { exponent: 2, ceilingCents: 100_000_000 };

describe('proposeBudgetCents', () => {
	it('averages over the covered months, rounded up to a whole unit', () => {
		// 100 + 0 + 201 over 3 months is 100.33, proposed 101: a quiet month counts as zero, not
		// skipped (Lunch Money's own fix).
		expect(
			proposeBudgetCents({
				monthlySpendCents: [10_000, 0, 20_100],
				recurringCents: 0,
				...EUR
			})
		).toEqual({ proposedCents: 10_100, source: 'average' });
	});

	it('proposes the recurring amount with no covered month at all', () => {
		expect(proposeBudgetCents({ monthlySpendCents: [], recurringCents: 999, ...EUR })).toEqual({
			proposedCents: 1_000,
			source: 'recurring'
		});
	});

	it('takes the recurring amount when it is larger than the average', () => {
		// A subscription that started last month: 15 in a 3-month average reads 5.
		expect(
			proposeBudgetCents({
				monthlySpendCents: [1_500, 0, 0],
				recurringCents: 1_500,
				...EUR
			})
		).toEqual({ proposedCents: 1_500, source: 'recurring' });
	});

	it('keeps the average when it is larger: recurring payments are a floor, not the whole spend', () => {
		expect(
			proposeBudgetCents({
				monthlySpendCents: [40_000, 40_000, 40_000],
				recurringCents: 1_500,
				...EUR
			})
		).toEqual({ proposedCents: 40_000, source: 'average' });
	});

	it('rounds at the currency exponent: whole yen stay whole', () => {
		expect(
			proposeBudgetCents({
				monthlySpendCents: [1_001, 1_000],
				recurringCents: 0,
				exponent: 0,
				ceilingCents: 1_000_000
			})
		).toEqual({ proposedCents: 1_001, source: 'average' });
	});

	it('proposes nothing for a category with no spend and no recurring payment', () => {
		expect(
			proposeBudgetCents({ monthlySpendCents: [0, 0, 0], recurringCents: 0, ...EUR })
		).toBeNull();
		expect(proposeBudgetCents({ monthlySpendCents: [], recurringCents: 0, ...EUR })).toBeNull();
	});

	it('refuses an amount above the ceiling rather than clamping it', () => {
		expect(
			proposeBudgetCents({
				monthlySpendCents: [100_000_100],
				recurringCents: 0,
				...EUR
			})
		).toBeNull();
		// On the ceiling exactly, it is proposed: the manual form accepts it too.
		expect(
			proposeBudgetCents({
				monthlySpendCents: [100_000_000],
				recurringCents: 0,
				...EUR
			})
		).toEqual({ proposedCents: 100_000_000, source: 'average' });
	});
});
