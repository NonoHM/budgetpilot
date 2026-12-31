import { describe, expect, it } from 'vitest';
import { decimalOf, isPriceCode, isUnlikelyMove, pricedCurrency } from './priceSources';

describe('a number of a source as the text a price is stored in', () => {
	it.each([
		[716.25, 0, '716.25'],
		[100, 0, '100'],
		[0.1 + 0.2, 0, '0.30000000000000004'],
		[1e-7, 0, '0.0000001'],
		[1.5e21, 0, null],
		[126.45, 2, '1.2645'],
		[5, 2, '0.05'],
		[1200, 2, '12']
	])('%d moved by %i', (value, shift, text) => {
		expect(decimalOf(value, shift)).toBe(text);
	});

	// A source that answers nothing, or zero, would empty the account.
	it.each([0, -1, NaN, Infinity, 1e-19])('refuses %d', (value) => {
		expect(decimalOf(value)).toBeNull();
	});
});

describe('the currency of a source', () => {
	it.each([
		['EUR', { currency: 'EUR', shift: 0 }],
		['GBp', { currency: 'GBP', shift: 2 }],
		['GBX', { currency: 'GBP', shift: 2 }],
		['GBP', { currency: 'GBP', shift: 0 }],
		['ZAc', { currency: 'ZAR', shift: 2 }],
		['ILA', { currency: 'ILS', shift: 2 }]
	])('%s', (code, read) => {
		expect(pricedCurrency(code)).toEqual(read);
	});

	it.each(['', 'eur', 'NOPE', 'constructor'])('refuses %s', (code) => {
		expect(pricedCurrency(code)).toBeNull();
	});
});

it('sends a code or an ISIN, never a name with a space nor a path', () => {
	for (const code of [
		'CW8.PA',
		'FR0010315770',
		'BRK-B',
		'^FCHI',
		'AAPL',
		'7203.T',
		'600519.SS',
		'EURUSD=X'
	])
		expect([code, isPriceCode(code)]).toEqual([code, true]);
	for (const code of [
		'',
		'PEA de Julie',
		'../v7',
		'A/B',
		'A?b=1',
		'A&b',
		'é',
		'..',
		'A'.repeat(13),
		'4242424242424242',
		'0612345678',
		'4242-4242-4242-4242',
		'06-12-34-56-78',
		'06.12.34.56.78',
		'BE00-1111-2222-3333'
	])
		expect([code, isPriceCode(code)]).toEqual([code, false]);
});

// A split or a source that changes its unit: the quantity, or the price, no longer fits.
it('tells a move no market makes in a day', () => {
	const moves = ['150', '149.99', '66.66', '66.67', '50', '100'].map((to) =>
		isUnlikelyMove('100', to)
	);
	expect(moves).toEqual([true, false, true, false, true, false]);
	expect(isUnlikelyMove('0', '3')).toBe(false);
	const coin = (to: string) => isUnlikelyMove('100', to, 'coingecko');
	expect(['500', '499', '20', '21'].map(coin)).toEqual([true, false, true, false]);
});
