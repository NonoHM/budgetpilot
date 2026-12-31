import { describe, expect, it } from 'vitest';
import { sumSelected } from './transactionSelection';

const row = (id: string, amountCents: number, currency = 'EUR', exponent = 2) => ({
	id,
	amountCents,
	currency,
	exponent
});

describe('sumSelected', () => {
	it('adds the rows of one currency, signs included', () => {
		expect(sumSelected([row('a', -1000), row('b', 250)])).toEqual([
			{ amountCents: -750, currency: 'EUR', exponent: 2 }
		]);
	});

	it('never adds two currencies, nor one currency in two exponents', () => {
		expect(
			sumSelected([row('a', -1000), row('b', -500, 'USD'), row('c', 1, 'EUR', 3), row('d', -1)])
		).toEqual([
			{ amountCents: -1001, currency: 'EUR', exponent: 2 },
			{ amountCents: -500, currency: 'USD', exponent: 2 },
			{ amountCents: 1, currency: 'EUR', exponent: 3 }
		]);
	});

	it('gives nothing for nothing', () => {
		expect(sumSelected([])).toEqual([]);
	});
});
