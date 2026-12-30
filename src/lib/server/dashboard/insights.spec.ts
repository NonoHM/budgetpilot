import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CategoryBudgetSummary } from '$lib/domain/budget';
import type { Transaction } from '$lib/domain/transaction';
import { allocationsOf, type CategoryAllocation } from '$lib/domain/allocation';
import { getEffectiveTransactionNature } from '$lib/server/transactions/nature';
import {
	budgetTodos,
	computeUnusualSpendingInsight,
	getRemainingDaysInMonth,
	rankAlertedBudgets,
	spendByEffectiveCategory
} from './insights';

function summary(overrides: Partial<CategoryBudgetSummary>): CategoryBudgetSummary {
	return {
		category: 'Restaurants',
		limitCents: 20000,
		carriedCents: 0,
		spentCents: 20000,
		remainingCents: 0,
		usagePercentage: 100,
		status: 'ok',
		isOverBudget: false,
		...overrides
	};
}

function transaction(overrides: Partial<Transaction>): Transaction {
	return {
		id: 'tx-1',
		date: '2026-06-10',
		label: 'Achat',
		amountCents: -1000,
		type: 'expense',
		category: 'Restaurants',
		source: 'manual',
		...overrides
	};
}

/**
 * The one CategoryAllocation an unsplit transaction fixture yields, resolved the same way the
 * production boundary does: `nature` defaults through the real getEffectiveTransactionNature rule
 * (never hand-typed here) when the fixture does not pin one, then allocationsOf (the real
 * remainder rule) turns the transaction into its allocation.
 */
function allocationOf(tx: Transaction): CategoryAllocation {
	const nature =
		tx.nature ??
		getEffectiveTransactionNature(
			{ amountCents: tx.amountCents, type: tx.type, category: tx.category },
			new Map()
		).nature;

	return allocationsOf({ ...tx, nature })[0];
}

describe('rankAlertedBudgets', () => {
	it('filters out ok budgets and ranks over_budget before near_limit', () => {
		const ranked = rankAlertedBudgets([
			summary({ category: 'OK', status: 'ok' }),
			summary({ category: 'Near', status: 'near_limit', usagePercentage: 85 }),
			summary({ category: 'Over', status: 'over_budget', remainingCents: -2300 })
		]);

		expect(ranked.map((s) => s.category)).toEqual(['Over', 'Near']);
	});

	it('ranks the most overshot budget first among several over_budget', () => {
		const ranked = rankAlertedBudgets([
			summary({ category: 'SmallOver', status: 'over_budget', remainingCents: -500 }),
			summary({ category: 'BigOver', status: 'over_budget', remainingCents: -5000 })
		]);

		expect(ranked.map((s) => s.category)).toEqual(['BigOver', 'SmallOver']);
	});

	it('ranks the closest-to-limit budget first among several near_limit', () => {
		const ranked = rankAlertedBudgets([
			summary({ category: 'A', status: 'near_limit', usagePercentage: 82 }),
			summary({ category: 'B', status: 'near_limit', usagePercentage: 95 })
		]);

		expect(ranked.map((s) => s.category)).toEqual(['B', 'A']);
	});
});

describe('budgetTodos', () => {
	it('lists every alerted budget, in its rank, with the days left', () => {
		expect(
			budgetTodos(
				[
					summary({ category: 'Fine' }),
					summary({ category: 'Near', status: 'near_limit', spentCents: 19000 }),
					summary({ category: 'Over', status: 'over_budget', remainingCents: -100 }),
					summary({ category: 'Worst', status: 'over_budget', remainingCents: -200 })
				],
				6
			)
		).toEqual(
			[
				{ category: 'Worst', status: 'over_budget', spentCents: 20000 },
				{ category: 'Over', status: 'over_budget', spentCents: 20000 },
				{ category: 'Near', status: 'near_limit', spentCents: 19000 }
			].map((line) => ({ kind: 'budget', limitCents: 20000, remainingDays: 6, ...line }))
		);
	});
});

describe('computeUnusualSpendingInsight', () => {
	// The window is every one of the last three months: with fewer the median equals the mean of
	// two (or is one month), and the sentence « vs your last 3 months » would no longer be true.
	it('returns null when one of the three historical months has no data', () => {
		const result = computeUnusualSpendingInsight(new Map([['Alimentation', 32000]]), [
			new Map([['Alimentation', 22000]]),
			new Map([['Alimentation', 22000]]),
			new Map()
		]);

		expect(result).toBeNull();
	});

	it('flags a category with a large increase vs its median month', () => {
		const result = computeUnusualSpendingInsight(new Map([['Alimentation', 32000]]), [
			new Map([['Alimentation', 22000]]),
			new Map([['Alimentation', 22100]]),
			new Map([['Alimentation', 21900]])
		]);

		expect(result).toEqual({
			kind: 'unusual-spending',
			category: 'Alimentation',
			currentCents: 32000,
			baselineCents: 22000,
			baselineMonths: 3,
			increasePercentage: (10000 / 22000) * 100
		});
	});

	// Separates median from mean: one spike month lifts the mean to the current figure (+0 %),
	// while the median stays on the two ordinary months (+100 %).
	it('is not hidden by one spike month in the history', () => {
		const result = computeUnusualSpendingInsight(new Map([['Loisirs', 20000]]), [
			new Map([['Loisirs', 10000]]),
			new Map([['Loisirs', 40000]]),
			new Map([['Loisirs', 10000]])
		]);

		expect(result).toMatchObject({ category: 'Loisirs', baselineCents: 10000 });
		expect(result?.increasePercentage).toBe(100);
	});

	// The other direction: one month with no spend in the category drags the mean to 20000, so
	// 27000 reads +35 % under the mean and -10 % against the median of 30000.
	it('is not raised by one empty month in the history', () => {
		const result = computeUnusualSpendingInsight(new Map([['Loisirs', 27000]]), [
			new Map([['Loisirs', 30000]]),
			new Map([['Alimentation', 5000]]),
			new Map([['Loisirs', 30000]])
		]);

		expect(result).toBeNull();
	});

	it('does not flag a category below the increase threshold', () => {
		const result = computeUnusualSpendingInsight(new Map([['Alimentation', 28500]]), [
			new Map([['Alimentation', 22000]]),
			new Map([['Alimentation', 22000]]),
			new Map([['Alimentation', 22000]])
		]);

		expect(result).toBeNull();
	});

	// The member's own thresholds (#1739). Each value sits on the bound it separates.
	it.each([
		['at the increase chosen', { percent: 50, fromCents: 2000 }, 33_000, true],
		['one cent under it', { percent: 50, fromCents: 2000 }, 32_999, false],
		['at the amount chosen', { percent: 20, fromCents: 33_000 }, 33_000, true],
		['one cent under the amount', { percent: 20, fromCents: 33_001 }, 33_000, false]
	])('%s', (_name, threshold, currentCents, listed) => {
		const usual = new Map([['Alimentation', 22_000]]);
		const result = computeUnusualSpendingInsight(
			new Map([['Alimentation', currentCents]]),
			[usual, usual, usual],
			new Set(),
			threshold
		);
		expect(result !== null).toBe(listed);
	});

	it('ignores categories with no historical baseline (median of 0)', () => {
		const result = computeUnusualSpendingInsight(new Map([['NouvelleCategorie', 5000]]), [
			new Map([['Alimentation', 22000]]),
			new Map([['Alimentation', 22000]]),
			new Map([['Alimentation', 22000]])
		]);

		expect(result).toBeNull();
	});

	it('ignores small absolute amounts even with a high percentage increase', () => {
		const result = computeUnusualSpendingInsight(new Map([['Divers', 1500]]), [
			new Map([['Divers', 500]]),
			new Map([['Divers', 500]]),
			new Map([['Divers', 500]])
		]);

		expect(result).toBeNull();
	});

	it('picks the category with the highest increase when several qualify', () => {
		const history = new Map([
			['Alimentation', 22000],
			['Loisirs', 20000]
		]);
		const result = computeUnusualSpendingInsight(
			new Map([
				['Alimentation', 30000],
				['Loisirs', 40000]
			]),
			[history, history, history]
		);

		expect(result?.category).toBe('Loisirs');
	});

	it('leaves out a category the list already names for its budget (#1518)', () => {
		const history = new Map([
			['Alimentation', 22000],
			['Loisirs', 20000]
		]);
		const result = computeUnusualSpendingInsight(
			new Map([
				['Alimentation', 30000],
				['Loisirs', 40000]
			]),
			[history, history, history],
			new Set(['Loisirs'])
		);

		expect(result?.category).toBe('Alimentation');
	});
});

describe('spendByEffectiveCategory', () => {
	it('excludes transfer and investment natures from spending totals', () => {
		const spend = spendByEffectiveCategory(
			[
				transaction({ id: '1', category: 'Épargne', amountCents: -50000, nature: 'transfer' }),
				transaction({ id: '2', category: 'Bourse', amountCents: -30000, nature: 'investment' }),
				transaction({ id: '3', category: 'Alimentation', amountCents: -2000, nature: 'spending' })
			].map(allocationOf)
		);

		expect(spend.get('Épargne')).toBeUndefined();
		expect(spend.get('Bourse')).toBeUndefined();
		expect(spend.get('Alimentation')).toBe(2000);
	});

	it('excludes income transactions', () => {
		const spend = spendByEffectiveCategory(
			[transaction({ id: '1', category: 'Salaire', amountCents: 320000, type: 'income' })].map(
				allocationOf
			)
		);

		expect(spend.size).toBe(0);
	});

	it("exclut une transaction income même quand sa nature est explicitement 'income'", () => {
		const spend = spendByEffectiveCategory(
			[
				transaction({
					id: '1',
					category: 'Revenus',
					amountCents: 320000,
					type: 'income',
					nature: 'income'
				})
			].map(allocationOf)
		);

		expect(spend.size).toBe(0);
	});
});

/**
 * Every instant here is written as a UTC literal, and the timezone is pinned rather than inherited.
 *
 * Both matter. `new Date(2026, 5, 24)` — the local-constructor form these tests used while the
 * function read the local clock — means a different instant on every machine, so the figures below
 * would move with the runner's timezone instead of with the code. And a UTC-only host cannot see
 * the defect at all: the local and UTC readings agree at every instant there, so the last test
 * would pass on the broken implementation. Node re-reads `process.env.TZ` on assignment (tzset).
 */
describe('getRemainingDaysInMonth', () => {
	const originalTz = process.env.TZ;

	beforeEach(() => {
		process.env.TZ = 'Europe/Paris';
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		if (originalTz === undefined) delete process.env.TZ;
		else process.env.TZ = originalTz;
	});

	it('returns 0 when the given month is not the current month', () => {
		vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'));
		expect(getRemainingDaysInMonth('2026-05')).toBe(0);
	});

	it('counts today as a remaining day (inclusive)', () => {
		vi.setSystemTime(new Date('2026-06-24T12:00:00.000Z'));
		expect(getRemainingDaysInMonth('2026-06')).toBe(7);
	});

	it('returns 1 on the last day of the month', () => {
		vi.setSystemTime(new Date('2026-06-30T12:00:00.000Z'));
		expect(getRemainingDaysInMonth('2026-06')).toBe(1);
	});

	it('handles February in a leap year', () => {
		vi.setSystemTime(new Date('2028-02-01T12:00:00.000Z'));
		expect(getRemainingDaysInMonth('2028-02')).toBe(29);
	});

	it('is based on UTC, matching the getCurrentMonth() the caller passes it', () => {
		// The pair has to share a basis. `loadDashboardInsights` calls getCurrentMonth() and hands
		// the result straight here, so a disagreement about which month is current answers 0 — and
		// the budget pace insight silently disappears from a month with thirty-one days left.
		//
		// Pinned at the far edge: 2026-08-31 23:30 UTC is already 2026-09-01 01:30 in Europe/Paris,
		// which is the instant that made /budgets print « septembre 2026 » over August's figures.
		vi.setSystemTime(new Date('2026-08-31T23:30:00.000Z'));
		expect(new Date().getMonth() + 1).toBe(9);
		expect(getRemainingDaysInMonth('2026-08')).toBe(1);
		expect(getRemainingDaysInMonth('2026-09')).toBe(0);
	});
});
