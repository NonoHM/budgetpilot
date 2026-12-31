import { describe, expect, it } from 'vitest';
import {
	gainOf,
	parseDecimal,
	positionValueCents,
	positionsBalanceCents,
	readTypedDecimal,
	QUANTITY,
	toTypedDecimal,
	UNIT_PRICE,
	convertPrice,
	shownPrice
} from './positions';
import { maxMinorUnits } from './money';
import { MAX_NET_WORTH_BALANCE_MAJOR } from './netWorth';

const EUR = { currency: 'EUR', exponent: 2 };
const JPY = { currency: 'JPY', exponent: 0 };
const value = (quantity: string, price: string, unit = EUR) =>
	positionValueCents({ quantity, price }, unit);

describe('a quantity and a price are kept as the decimal text they were typed in', () => {
	it.each([
		['12', '12'],
		['12.50', '12.5'],
		['1 250.75', '1250.75'],
		['0.00012345', '0.00012345'],
		['0.000000000000000001', '0.000000000000000001'],
		['007', '7'],
		['10.000', '10']
	])('reads %s as %s', (typed, stored) => {
		expect(parseDecimal(typed, QUANTITY)).toBe(stored);
	});

	it.each(['', '0', '0.000', '-1', '+1', '1e3', '1.2.3', '1,5', '.5', '5.', 'abc', '1'.repeat(13)])(
		'refuses %j as a quantity',
		(typed) => {
			expect(parseDecimal(typed, QUANTITY)).toBeNull();
		}
	);

	it('accepts a price of zero, for a security worth nothing, and never a negative one', () => {
		expect(parseDecimal('0', UNIT_PRICE)).toBe('0');
		expect(parseDecimal('0.00', UNIT_PRICE)).toBe('0');
		expect(parseDecimal('-0.01', UNIT_PRICE)).toBeNull();
	});

	it('refuses one decimal more than the limit rather than rounding it', () => {
		expect(parseDecimal(`0.${'1'.repeat(18)}`, QUANTITY)).toBe(`0.${'1'.repeat(18)}`);
		expect(parseDecimal(`0.${'1'.repeat(19)}`, QUANTITY)).toBeNull();
	});

	it('takes a comma as the decimal in French only, where it cannot group thousands', () => {
		expect(readTypedDecimal('1 250,75', 'fr', QUANTITY)).toBe('1250.75');
		expect(readTypedDecimal('1.234,5', 'fr', QUANTITY)).toBeNull();
		expect(readTypedDecimal('1,234', 'en', QUANTITY)).toBeNull();
		expect(readTypedDecimal('1.5', 'en', QUANTITY)).toBe('1.5');
	});

	it('reads what it stored as the same value', () => {
		for (const text of ['12.5', '0.00012345', '1250']) {
			expect(parseDecimal(text, QUANTITY)).toBe(text);
		}
	});
});

describe('the value of a position', () => {
	it.each([
		['10', '12.34', 12_340],
		['0.1', '0.2', 2],
		['0.00012345', '84321.5', 1_041],
		['3', '0.005', 2],
		['1', '0.004', 0],
		['1', '0.005', 1]
	])('is %s x %s = %i cents, rounded half up', (quantity, price, cents) => {
		expect(value(quantity, price)).toBe(cents);
	});

	it('is exact where floating point is not', () => {
		// 1.005 * 100 is 100.49999999999999 in floating point.
		expect(value('1', '1.005')).toBe(101);
	});

	it('uses the exponent of the account', () => {
		expect(value('3', '1500.5', JPY)).toBe(4_502);
	});

	it('is null past what a balance can hold', () => {
		expect(value('100000000000', '1')).toBe(10_000_000_000_000);
		expect(value('100000000000', '1.01')).toBeNull();
	});
});

describe('the balance is the positions plus the cash', () => {
	const held = [
		{ quantity: '10', price: '12.34' },
		{ quantity: '2', price: '50' }
	];

	it('adds each value once rounded, so it is the sum of what the lines show', () => {
		expect(positionsBalanceCents(held, 5_000, EUR)).toBe(12_340 + 10_000 + 5_000);
		const thirds = Array.from({ length: 3 }, () => ({ quantity: '1', price: '0.005' }));
		expect(positionsBalanceCents(thirds, 0, EUR)).toBe(3);
	});

	it('takes cash below zero, as a margin account has', () => {
		expect(positionsBalanceCents(held, -2_340, EUR)).toBe(20_000);
	});

	it('is null when one position or the total cannot be held', () => {
		const large = { quantity: '100000000000', price: '1' };
		expect(positionsBalanceCents([large, large], 0, EUR)).toBeNull();
	});
});

describe('the gain', () => {
	it('counts only the positions with a total paid, and says how many', () => {
		const gain = gainOf(
			[
				{ quantity: '10', price: '12', paidCents: 10_000 },
				{ quantity: '5', price: '100', paidCents: null }
			],
			EUR
		);
		expect(gain).toEqual({ cents: 2_000, paidCents: 10_000, counted: 1, of: 2 });
	});

	it('is a loss below what was paid', () => {
		expect(gainOf([{ quantity: '1', price: '80', paidCents: 10_000 }], EUR)?.cents).toBe(-2_000);
	});

	it('counts a position that cost nothing', () => {
		expect(gainOf([{ quantity: '1', price: '80', paidCents: 0 }], EUR)?.cents).toBe(8_000);
	});

	it('is null only past what a number holds exactly', () => {
		const KWD = { currency: 'KWD', exponent: 3 };
		const paidCents = maxMinorUnits(MAX_NET_WORTH_BALANCE_MAJOR, KWD);
		const line = { quantity: '1', price: '0', paidCents };
		expect(gainOf([line, line], KWD)?.cents).toBe(-2 * paidCents);
		expect(
			gainOf(
				Array.from({ length: 500 }, () => line),
				KWD
			)
		).toBeNull();
		// Worth what it cost: the gain is zero, and only the price paid is too large.
		const even = { quantity: '1', price: '100000000000', paidCents };
		expect(gainOf([even], KWD)?.cents).toBe(0);
		expect(
			gainOf(
				Array.from({ length: 500 }, () => even),
				KWD
			)
		).toBeNull();
	});

	it('is null, never zero, when no position has a total paid', () => {
		expect(gainOf([{ quantity: '1', price: '80', paidCents: null }], EUR)).toBeNull();
		expect(gainOf([], EUR)).toBeNull();
	});
});

describe('a stored decimal in a field', () => {
	it.each([
		['31.8', 'fr', 2, '31,80'],
		['31.8425', 'fr', 2, '31,8425'],
		['210', 'en', 0, '210'],
		['0.5', 'en', 0, '0.5']
	])('%s in %s', (stored, locale, decimals, shown) => {
		expect(toTypedDecimal(stored, locale, decimals)).toBe(shown);
		expect(readTypedDecimal(shown, locale, UNIT_PRICE)).toBe(stored);
	});
});

describe('a price in another currency', () => {
	// Units per euro, as the ECB quotes them.
	it.each([
		['100', { from: '1.25', to: '1' }, '80'],
		['100', { from: '1', to: '1.25' }, '125'],
		['187.45', { from: '1.1718', to: '1' }, '159.967571257893838539'],
		['3', { from: '1.5', to: '160.25' }, '320.5'],
		['0', { from: '1.25', to: '1' }, '0'],
		['0.000000000000000001', { from: '1', to: '1' }, '0.000000000000000001'],
		// Half of the last decimal goes up, less goes down.
		['0.000000000000000001', { from: '2', to: '1' }, '0.000000000000000001'],
		['0.000000000000000001', { from: '2.1', to: '1' }, '0']
	])('%s at %o is %s', (quoted, exchange, price) => {
		expect(convertPrice(quoted, exchange)).toBe(price);
	});

	it('is null past what a price holds', () => {
		expect(convertPrice('999999999999', { from: '1', to: '1' })).toBe('999999999999');
		expect(convertPrice('999999999999', { from: '1', to: '1.1' })).toBeNull();
	});

	it('shows the price as it was typed, in its own currency', () => {
		const held = { quantity: '1', price: '80' };
		expect(shownPrice(held, EUR)).toEqual({ price: '80', denomination: EUR });
		expect(shownPrice({ ...held, quotedPrice: '100', quotedCurrency: 'USD' }, EUR)).toEqual({
			price: '100',
			denomination: { currency: 'USD', exponent: 2 }
		});
	});
});
