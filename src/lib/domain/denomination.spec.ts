import { describe, expect, it } from 'vitest';
import { formatBudgetDelta, formatCents, formatSpentOfLimit } from './budget';
import { formatGoalDelta } from './savingsGoal';
import { formatAmountRangeBounds } from './upcomingBills';
import { validateTransaction } from './transaction';
import { parseManualAmountCents, sameDenomination, type Denomination } from './money';
import { computeNetWorthTotal, parseNetWorthBalanceCents } from './netWorth';
import { partitionByCurrency } from './leftOut';

/**
 * #1451, the plumbing half: every money reader and writer takes the PAIR, never a code alone and
 * never an exponent of 2 by assumption. Measured before the change: `parseManualAmountCents('1000')`
 * gave 100000, so a yen account would have shown ¥100,000 for a 1,000 yen entry.
 */
// ISO 4217 minor units: euro 2, yen 0, Kuwaiti dinar 3.
const EUR: Denomination = { currency: 'EUR', exponent: 2 };
const JPY: Denomination = { currency: 'JPY', exponent: 0 };
const KWD: Denomination = { currency: 'KWD', exponent: 3 };
/** The same code at another exponent: a different unit, never added to EUR at 2. */
const EUR_AT_3: Denomination = { currency: 'EUR', exponent: 3 };

describe('parsers read the destination exponent', () => {
	it('a manual amount', () => {
		expect(parseManualAmountCents('1000', JPY)).toBe(1000);
		expect(parseManualAmountCents('10.5', JPY)).toBeNull();
		expect(parseManualAmountCents('10.5', EUR)).toBe(1050);
		expect(parseManualAmountCents('1.234', KWD)).toBe(1234);
	});

	it('a net worth balance', () => {
		expect(parseNetWorthBalanceCents('1 000', JPY)).toBe(1000);
		expect(parseNetWorthBalanceCents('1 000', EUR)).toBe(100000);
	});
});

describe('formatCents formats with the pair', () => {
	it('shows no decimals for yen and three for dinar', () => {
		expect(formatCents(1000, 'en', JPY)).toBe('¥1,000');
		expect(formatCents(1234, 'en', KWD)).toBe('KWD 1.234');
		expect(formatCents(1050, 'en', EUR)).toBe('€10.50');
	});
});

describe('totals compare the pair, not the code', () => {
	it('sameDenomination', () => {
		expect(sameDenomination(EUR, { currency: 'EUR', exponent: 2 })).toBe(true);
		expect(sameDenomination(EUR, EUR_AT_3)).toBe(false);
		expect(sameDenomination(EUR, JPY)).toBe(false);
	});

	it('partitionByCurrency leaves out a row at another exponent and counts it', () => {
		const rows = [
			{ id: 'a', ...EUR },
			{ id: 'b', ...EUR_AT_3 }
		];
		const { counted, leftOut } = partitionByCurrency(rows, EUR);
		expect(counted.map((row) => row.id)).toEqual(['a']);
		expect(leftOut).toEqual({ count: 1, currencies: ['EUR'] });
	});

	it('the net worth total adds the totals pair only', () => {
		const accounts = [
			{ type: 'checking' as const, balanceCents: 100, ...EUR },
			{ type: 'checking' as const, balanceCents: 7000, ...EUR_AT_3 }
		];
		expect(computeNetWorthTotal(accounts, EUR)).toBe(100);
	});
});

describe('the transaction bound is in major units of the row (#1451, contradiction pass B)', () => {
	it('accepts 200,000 dinar and refuses 2,000,000', () => {
		const row = {
			id: 'r1',
			date: '2026-11-02',
			label: 'Rent',
			category: 'Logement',
			type: 'expense' as const,
			source: 'manual' as const
		};
		expect(validateTransaction({ ...row, amountCents: -200_000_000 }, KWD).ok).toBe(true);
		expect(validateTransaction({ ...row, amountCents: -2_000_000_000 }, KWD)).toEqual({
			ok: false,
			violations: ['amount-too-large']
		});
		expect(validateTransaction({ ...row, amountCents: 100_000_001 }, EUR)).toEqual({
			ok: false,
			violations: ['amount-too-large']
		});
	});
});

// #1451, second half: the sentences built around a figure take the pair too. Before: a yen budget
// with ¥3,000 left read « 30,00 € ».
describe('#1451: sentences around a figure are in its pair', () => {
	const JPY: Denomination = { currency: 'JPY', exponent: 0 };
	const noEuro = (text: string) => expect(text).not.toMatch(/€|[.,]\d{2}\b/);

	it('formatBudgetDelta', () => noEuro(formatBudgetDelta(2_000, 5_000, JPY).text));
	it('formatSpentOfLimit', () => noEuro(formatSpentOfLimit(2_000, 5_000, JPY)));
	it('formatGoalDelta', () => noEuro(formatGoalDelta('in_progress', 3_000, JPY).text));
	it('formatAmountRangeBounds', () => {
		const { min, max } = formatAmountRangeBounds(3_000, 4_000, '-', 'fr', JPY);
		expect(`${min} ${max}`).toMatch(/3\s?000/);
		noEuro(`${min} ${max}`);
	});
});
