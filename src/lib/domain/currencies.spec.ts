import { describe, expect, it } from 'vitest';
import { CURRENCY_CODES, denominationOf } from './currencies';

describe('denominationOf (#1451)', () => {
	it('returns the ISO 4217 minor units beside the code', () => {
		expect(denominationOf('EUR')).toEqual({ currency: 'EUR', exponent: 2 });
		expect(denominationOf('GBP')).toEqual({ currency: 'GBP', exponent: 2 });
		expect(denominationOf('JPY')).toEqual({ currency: 'JPY', exponent: 0 });
		expect(denominationOf('KWD')).toEqual({ currency: 'KWD', exponent: 3 });
	});

	it('follows ISO, not the runtime, where the two differ', () => {
		// ICU rounds HUF and IDR to whole units by default; ISO 4217 lists 2 minor units. The exponent
		// is stored on every row, so it cannot move with the Node release.
		expect(denominationOf('HUF')?.exponent).toBe(2);
		expect(denominationOf('IDR')?.exponent).toBe(2);
	});

	it('refuses a code ISO 4217 does not list as a currency', () => {
		for (const code of [
			'TTC',
			'XXX',
			'XAU',
			'CLF',
			'eur',
			' EUR',
			'',
			'EURO',
			'toString',
			'__proto__',
			'constructor'
		]) {
			expect(denominationOf(code)).toBeNull();
		}
	});

	it('lists every code it accepts, sorted, once', () => {
		expect(CURRENCY_CODES).toContain('EUR');
		expect([...CURRENCY_CODES].sort()).toEqual([...CURRENCY_CODES]);
		expect(new Set(CURRENCY_CODES).size).toBe(CURRENCY_CODES.length);
		for (const code of CURRENCY_CODES) expect(denominationOf(code)?.currency).toBe(code);
	});
});
