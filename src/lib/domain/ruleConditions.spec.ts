import { describe, expect, it } from 'vitest';
import { ruleConditionsHold, type RuleConditions } from './ruleConditions';

const NONE: RuleConditions = {
	accountId: null,
	direction: null,
	amountMinMinor: null,
	amountMaxMinor: null,
	amountCurrency: null,
	amountExponent: null
};

const row = { accountId: 'acc-1', amountCents: -2500, currency: 'EUR', exponent: 2, type: null };

describe('ruleConditionsHold', () => {
	it('holds for every row when the rule sets no condition', () => {
		expect(ruleConditionsHold(row, NONE)).toBe(true);
		expect(ruleConditionsHold({ ...row, amountCents: 0 }, NONE)).toBe(true);
	});

	it('narrows to one account', () => {
		const rule = { ...NONE, accountId: 'acc-1' };
		expect(ruleConditionsHold(row, rule)).toBe(true);
		expect(ruleConditionsHold({ ...row, accountId: 'acc-2' }, rule)).toBe(false);
	});

	it('reads the direction from the sign of the amount', () => {
		expect(ruleConditionsHold(row, { ...NONE, direction: 'debit' })).toBe(true);
		expect(ruleConditionsHold(row, { ...NONE, direction: 'credit' })).toBe(false);
		expect(
			ruleConditionsHold({ ...row, amountCents: 2500 }, { ...NONE, direction: 'credit' })
		).toBe(true);
		// Zero is neither: a direction condition never holds on it.
		const zero = { ...row, amountCents: 0 };
		expect(ruleConditionsHold(zero, { ...NONE, direction: 'debit' })).toBe(false);
		expect(ruleConditionsHold(zero, { ...NONE, direction: 'credit' })).toBe(false);
	});

	it('reads the direction from the row type where one is stored', () => {
		// SEPARATES « the direction is the kind » FROM « it is the stored sign »: an imported row
		// stores the magnitude and its direction in `type` (persist.ts), so an imported expense is
		// positive and a sign-only reading files it as money in.
		const imported = { ...row, amountCents: 2500, type: 'expense' };
		expect(ruleConditionsHold(imported, { ...NONE, direction: 'debit' })).toBe(true);
		expect(ruleConditionsHold(imported, { ...NONE, direction: 'credit' })).toBe(false);
		const income = { ...row, amountCents: 2500, type: 'income' };
		expect(ruleConditionsHold(income, { ...NONE, direction: 'credit' })).toBe(true);
		expect(ruleConditionsHold(income, { ...NONE, direction: 'debit' })).toBe(false);
	});

	const range = (min: number | null, max: number | null): RuleConditions => ({
		...NONE,
		amountMinMinor: min,
		amountMaxMinor: max,
		amountCurrency: 'EUR',
		amountExponent: 2
	});

	it('compares the magnitude inclusively at both bounds', () => {
		// 2500 is the boundary value where `<` and `<=` disagree, on each side.
		expect(ruleConditionsHold(row, range(2500, 2500))).toBe(true);
		expect(ruleConditionsHold(row, range(2501, null))).toBe(false);
		expect(ruleConditionsHold(row, range(null, 2499))).toBe(false);
		expect(ruleConditionsHold(row, range(1000, null))).toBe(true);
		expect(ruleConditionsHold(row, range(null, 5000))).toBe(true);
	});

	it('never matches an amount in another denomination', () => {
		expect(ruleConditionsHold({ ...row, currency: 'USD' }, range(1000, 5000))).toBe(false);
		// Same code, other exponent: not the same unit (sameDenomination).
		expect(ruleConditionsHold({ ...row, exponent: 0 }, range(1000, 5000))).toBe(false);
	});

	it('requires every condition it sets', () => {
		const rule = { ...range(1000, 5000), accountId: 'acc-1', direction: 'credit' as const };
		expect(ruleConditionsHold(row, rule)).toBe(false);
		expect(ruleConditionsHold({ ...row, amountCents: 2500 }, rule)).toBe(true);
	});
});
