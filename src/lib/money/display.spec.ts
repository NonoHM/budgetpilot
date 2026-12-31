import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ page: { data: {} as Record<string, unknown> } }));
vi.mock('$app/state', () => state);

import * as budget from '$lib/domain/budget';
import { formatMoney as domainMoney, money } from '$lib/domain/money';
import { formatGoalDelta as domainGoalDelta } from '$lib/domain/savingsGoal';
import {
	formatAmountRangeBounds as domainBounds,
	formatBalanceRange as domainBalanceRange
} from '$lib/domain/upcomingBills';
import * as m from '$lib/paraglide/messages';
import * as display from './display';

const EUR = { currency: 'EUR', exponent: 2 };
const JPY = { currency: 'JPY', exponent: 0 };
const DOTS = '●●●●';
const hide = () => (state.page.data = { amountsHidden: true });

afterEach(() => (state.page.data = {}));

/** #1826: one door for every amount on a screen, the domain's own words until the member hides them. */
describe('amounts shown', () => {
	it('writes a quantity and its price with every decimal they have', () => {
		const spaced = (text: string) => text.replace(/\s/g, ' ');
		const coin = { quantity: '0.00012345', price: '84321.5' };
		expect(spaced(display.formatHolding(coin, EUR))).toBe('0,00012345 × 84 321,50 €');
		expect(spaced(display.formatHolding({ quantity: '210', price: '31.8425' }, EUR))).toBe(
			'210 × 31,8425 €'
		);
		hide();
		expect(display.formatHolding(coin, EUR)).toBe(DOTS);
	});

	it('writes what the domain writes', () => {
		for (const [cents, unit, sign] of [
			[123_456, EUR, 'auto'],
			[-500, JPY, 'exceptZero']
		] as const) {
			expect(display.formatCents(cents, 'fr', unit, sign)).toBe(
				budget.formatCents(cents, 'fr', unit, sign)
			);
		}
		const axis = { locale: 'en', compact: true, maximumFractionDigits: 1 };
		expect(display.formatMoney(money(150_000_000), axis)).toBe(
			domainMoney(money(150_000_000), axis)
		);
		expect(display.formatBudgetDelta(9_000, 5_000, JPY)).toEqual(
			budget.formatBudgetDelta(9_000, 5_000, JPY)
		);
		expect(display.formatGoalDelta('in_progress', 700, JPY)).toEqual(
			domainGoalDelta('in_progress', 700, JPY)
		);
		expect(display.formatAmountRangeBounds(7_400, 9_600, '−', 'fr', EUR)).toEqual(
			domainBounds(7_400, 9_600, '−', 'fr', EUR)
		);
		expect(display.formatSpokenCents(2_000, EUR)).toMatch(/^20[.,]00 euros$/);
	});
});

describe('a change and its percentage', () => {
	it.each([
		[105_850, 955_760, '+1 058,50 € (+11,1 %)'],
		[-7_360, 164_160, '-73,60 € (-4,5 %)'],
		// Out of a debt of 100 by 50: better, whatever the sign it is counted from.
		[5_000, -10_000, '+50,00 € (+50,0 %)'],
		[5_000, 0, '+50,00 €'],
		[0, 100, '0,00 € (0,0 %)']
	])('%i from %i', (change, from, shown) => {
		expect(display.formatChange(change, from, EUR).replace(/\s/g, ' ')).toBe(shown);
	});
});

describe('amounts hidden', () => {
	it('writes the same dots whatever the size, the currency or the locale', () => {
		hide();
		for (const cents of [0, 5, 123_456, 98_765_432_100]) {
			expect(display.formatCents(cents, 'fr', EUR)).toBe(DOTS);
			expect(display.formatCents(cents, 'en', JPY)).toBe(DOTS);
		}
	});

	it('hides the amounts of a refused row, and leaves its date and its label', () => {
		const row =
			'31/02/2026 | 2026-02-31 | 31.02.2026 | RENT 12 | -850.00 | 1 234,56 € | 12.00 EUR | CB';
		expect(display.formatRowPreview(row)).toBe(row);
		hide();
		expect(display.formatRowPreview(row)).toBe(
			`31/02/2026 | 2026-02-31 | 31.02.2026 | RENT 12 | ${DOTS} | ${DOTS} | ${DOTS} | CB`
		);
	});

	it('keeps the sign the amount would carry', () => {
		hide();
		expect(display.formatCents(-500, 'en', EUR)).toBe(`-${DOTS}`);
		expect(display.formatCents(500, 'en', EUR, 'exceptZero')).toBe(`+${DOTS}`);
		expect(display.formatCents(0, 'en', EUR, 'exceptZero')).toBe(DOTS);
	});

	it('hides the amount inside a sentence and keeps its tone', () => {
		hide();
		const over = display.formatBudgetDelta(9_000, 5_000, EUR);
		expect(over.tone).toBe('danger');
		expect(over.text).toBe(m.budget_delta_over({ amount: DOTS }));
		expect(display.formatBudgetDelta(1_000, 5_000, EUR).text).not.toMatch(/\d/);
		const goal = display.formatGoalDelta('in_progress', 70_000, EUR).text;
		expect(goal).toContain(DOTS);
		expect(goal).not.toMatch(/\d/);
	});

	it('hides both bounds of a balance, each with the sign it would carry (#1194)', () => {
		expect(display.formatBalanceRange(-12_345, 257_655, 'fr', EUR)).toEqual(
			domainBalanceRange(-12_345, 257_655, 'fr', EUR)
		);
		hide();
		expect(display.formatBalanceRange(-12_345, 257_655, 'fr', EUR)).toEqual({
			min: `-${DOTS}`,
			max: DOTS
		});
		// Shown, -0.30 is rounded up to zero, which has no sign.
		expect(display.formatBalanceRange(-50_000, -30, 'fr', EUR).max).toBe(DOTS);
	});

	it('hides both bounds of a range, and an amount read aloud', () => {
		hide();
		expect(display.formatAmountRangeBounds(7_400, 9_600, '−', 'fr', EUR)).toEqual({
			min: `−${DOTS}`,
			max: `−${DOTS}`
		});
		expect(display.formatSpokenCents(2_000, EUR)).toBe(DOTS);
	});

	it('leaves the domain formatters alone: an export or the API never reads the choice', () => {
		hide();
		expect(budget.formatCents(123_456, 'en', EUR)).toBe('€1,234.56');
	});
});
