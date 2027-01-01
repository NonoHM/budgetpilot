import { describe, expect, it } from 'vitest';
import { allocationsOf, type CategoryAllocation } from './allocation';
import * as m from '$lib/paraglide/messages';
import { byUrgency, carriedCents, formatBudgetDelta, summarizeMonthlyBudget } from './budget';
import { getEffectiveTransactionNature } from '$lib/server/transactions/nature';
import type { Transaction, TransactionNature } from './transaction';

/**
 * Builds the one CategoryAllocation an unsplit transaction always yields, the same way the
 * production boundary does: when the fixture pins no `nature`, it is resolved through the real
 * getEffectiveTransactionNature default (never hand-typed here — that rule belongs to
 * server/transactions/nature.ts), then allocationsOf (the real remainder rule) turns the whole
 * transaction into its allocation. These fixtures test money aggregation, so the honest input for
 * summarizeMonthlyBudget is the allocation, not the transaction it came from.
 */
function unsplitAllocation(
	overrides: Omit<Transaction, 'nature'> & { nature?: TransactionNature }
): CategoryAllocation {
	const nature =
		overrides.nature ??
		getEffectiveTransactionNature(
			{ amountCents: overrides.amountCents, type: overrides.type, category: overrides.category },
			new Map()
		).nature;

	return allocationsOf({ ...overrides, nature })[0];
}

const baseFixtures: Array<Omit<Transaction, 'nature'> & { nature?: TransactionNature }> = [
	{
		id: 'income',
		date: '2026-06-01',
		label: 'Salaire',
		amountCents: 250_000,
		category: 'Revenus',
		source: 'manual'
	},
	{
		id: 'rent',
		date: '2026-06-02',
		label: 'Loyer',
		amountCents: -80_000,
		category: 'Logement',
		source: 'manual'
	},
	{
		id: 'food',
		date: '2026-06-03',
		label: 'Courses',
		amountCents: -12_345,
		category: 'Alimentation',
		source: 'csv'
	},
	{
		id: 'old',
		date: '2026-05-28',
		label: 'Ancien achat',
		amountCents: -99_999,
		category: 'Loisirs',
		source: 'manual'
	}
];

const allocations: CategoryAllocation[] = baseFixtures.map(unsplitAllocation);

describe('summarizeMonthlyBudget', () => {
	it('retourne un dashboard mensuel vide sans fixture', () => {
		expect.assertions(4);

		const summary = summarizeMonthlyBudget([], [], '2026-06');

		expect(summary.incomeCents).toBe(0);
		expect(summary.expenseCents).toBe(0);
		expect(summary.balanceCents).toBe(0);
		expect(summary.categorySummaries).toEqual([]);
	});

	it('calcule revenus, dépenses et solde mensuel en centimes', () => {
		expect.assertions(3);

		const summary = summarizeMonthlyBudget(allocations, [], '2026-06');

		expect(summary.incomeCents).toBe(250_000);
		expect(summary.expenseCents).toBe(92_345);
		expect(summary.balanceCents).toBe(157_655);
	});

	it('compte toutes les transactions income et expense du mois', () => {
		expect.assertions(3);

		const summary = summarizeMonthlyBudget(
			[
				...allocations,
				unsplitAllocation({
					id: 'internal',
					date: '2026-06-04',
					label: 'Virement interne',
					amountCents: 100_000,
					type: 'income',
					category: 'Virement interne',
					source: 'banque_populaire'
				})
			],
			[],
			'2026-06'
		);

		expect(summary.incomeCents).toBe(350_000);
		expect(summary.expenseCents).toBe(92_345);
		expect(summary.balanceCents).toBe(257_655);
	});

	it('détecte un dépassement de budget par catégorie', () => {
		expect.assertions(2);

		const summary = summarizeMonthlyBudget(
			allocations,
			[
				{ category: 'Logement', limitCents: 75_000 },
				{ category: 'Alimentation', limitCents: 20_000 }
			],
			'2026-06'
		);

		expect(summary.categorySummaries[0]).toMatchObject({
			category: 'Logement',
			spentCents: 80_000,
			remainingCents: -5_000,
			usagePercentage: 107,
			status: 'over_budget',
			isOverBudget: true
		});
		expect(summary.categorySummaries[1]).toMatchObject({
			category: 'Alimentation',
			spentCents: 12_345,
			remainingCents: 7_655,
			usagePercentage: 62,
			status: 'ok',
			isOverBudget: false
		});
	});

	it('marque les budgets proches de la limite a partir de 80 %', () => {
		expect.assertions(1);

		const summary = summarizeMonthlyBudget(
			allocations,
			[{ category: 'Alimentation', limitCents: 15_000 }],
			'2026-06'
		);

		expect(summary.categorySummaries[0]).toMatchObject({
			category: 'Alimentation',
			usagePercentage: 82,
			status: 'near_limit'
		});
	});

	it('n inclut pas un transfert dans le budget sans enveloppe explicite', () => {
		expect.assertions(2);

		const summary = summarizeMonthlyBudget(
			[
				...allocations,
				unsplitAllocation({
					id: 'transfer',
					date: '2026-06-05',
					label: 'Virement interne',
					amountCents: -30_000,
					type: 'expense',
					category: 'Transfert',
					source: 'csv',
					nature: 'transfer'
				})
			],
			[{ category: 'Logement', limitCents: 100_000 }],
			'2026-06'
		);

		expect(summary.categorySummaries[0].spentCents).toBe(80_000);
		expect(summary.expenseCents).toBe(122_345);
	});
});

/**
 * #1456: a ticked budget carries what it did not spend into the next month. Each case names the
 * break it separates: a carry that adds overspend, a carry that does not chain, a carry that
 * includes the start month itself, and a carry that ignores the start month.
 */
describe('carriedCents (#1456)', () => {
	const spent = (byMonth: Record<string, number>) => (month: string) => byMonth[month] ?? 0;

	it('carries the issue figure: 100 ceiling, 60 spent in May, ticked in May gives 40 in June', () => {
		expect(carriedCents(10_000, '2026-05', '2026-06', spent({ '2026-05': 6_000 }))).toBe(4_000);
	});

	it('carries nothing into the month the box was ticked', () => {
		expect(carriedCents(10_000, '2026-06', '2026-06', spent({ '2026-05': 0 }))).toBe(0);
	});

	it('carries nothing while the box is off', () => {
		expect(carriedCents(10_000, null, '2026-06', spent({ '2026-05': 0 }))).toBe(0);
	});

	it('never carries an overspend', () => {
		expect(carriedCents(10_000, '2026-05', '2026-06', spent({ '2026-05': 15_000 }))).toBe(0);
	});

	it('chains: an unspent carry keeps rolling, an overspend eats only the available amount', () => {
		// April 30 left, May available 130 with 120 spent leaves 10, June gets 10.
		const months = spent({ '2026-04': 7_000, '2026-05': 12_000 });
		expect(carriedCents(10_000, '2026-04', '2026-06', months)).toBe(1_000);
		// Overspend in April does not reduce May's own ceiling.
		const over = spent({ '2026-04': 50_000, '2026-05': 0 });
		expect(carriedCents(10_000, '2026-04', '2026-06', over)).toBe(10_000);
	});

	it('walks every month from the earliest storable start', () => {
		// 1026 years and 11 months, each leaving the whole 1 ceiling.
		expect(carriedCents(1, '1000-01', '2026-12', () => 0)).toBe(1026 * 12 + 11);
	});

	it('crosses a year boundary', () => {
		expect(carriedCents(10_000, '2025-12', '2026-01', spent({ '2025-12': 2_500 }))).toBe(7_500);
	});
});

describe('summarizeBudgetAllocations with a carry (#1456)', () => {
	it('compares spend against ceiling plus carry and reports where the extra came from', () => {
		const allocations = [
			unsplitAllocation({
				id: 'food',
				date: '2026-06-03',
				label: 'Market',
				amountCents: -12_000,
				type: 'expense',
				category: 'Food',
				source: 'manual'
			})
		];
		const [line] = summarizeMonthlyBudget(
			allocations,
			[{ category: 'Food', limitCents: 10_000, carriedCents: 4_000 }],
			'2026-06'
		).categorySummaries;
		expect(line).toMatchObject({
			limitCents: 14_000,
			carriedCents: 4_000,
			spentCents: 12_000,
			remainingCents: 2_000,
			isOverBudget: false
		});
	});

	it('reports a zero carry for a budget that has none', () => {
		const [line] = summarizeMonthlyBudget(
			[],
			[{ category: 'Food', limitCents: 10_000 }],
			'2026-06'
		).categorySummaries;
		expect(line).toMatchObject({ limitCents: 10_000, carriedCents: 0 });
	});
});

describe('byUrgency', () => {
	it('puts over, then near the limit, then the rest, each in the order it came', () => {
		const budget = (id: string, spentCents: number) => ({ id, spentCents, availableCents: 10_000 });
		const given = [
			budget('ok-1', 7_999),
			budget('near-1', 10_000),
			budget('over-1', 10_001),
			budget('ok-2', 0),
			budget('near-2', 8_000),
			budget('over-2', 20_000)
		];
		expect(byUrgency(given).map(({ id }) => id)).toEqual([
			'over-1',
			'over-2',
			'near-1',
			'near-2',
			'ok-1',
			'ok-2'
		]);
		expect(given[0].id).toBe('ok-1');
	});
});

describe('formatBudgetDelta, spent to the last cent', () => {
	it('says it is used up, and never on a budget of zero with nothing spent', () => {
		const text = (spent: number, limit: number) => formatBudgetDelta(spent, limit).text;
		expect(text(74_500, 74_500)).toBe(m.budget_delta_used_up());
		expect(text(74_499, 74_500)).toContain('0,01');
		expect(text(74_501, 74_500)).toContain('0,01');
		expect(text(0, 0)).not.toBe(m.budget_delta_used_up());
	});
});
