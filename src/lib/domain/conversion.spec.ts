import { describe, expect, it } from 'vitest';
import {
	convertMinor,
	oldestWaiting,
	rateLookupOf,
	toBase,
	toBaseParts,
	type Rates
} from './conversion';
import fc from 'fast-check';
import { rateOn } from './exchangeRate';
import type { DatedRate } from './exchangeRate';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const rate = (iso: string, currency: string, value: string): DatedRate => ({
	date: day(iso),
	currency,
	rate: value
});
const EUR = { currency: 'EUR', exponent: 2 };
const GBP = { currency: 'GBP', exponent: 2 };
const USD = { currency: 'USD', exponent: 2 };
const JPY = { currency: 'JPY', exponent: 0 };
const none: Rates = { member: [], reference: [] };

describe('convertMinor (#1453): exact, half away from zero, refused past a safe integer', () => {
	// Separates « amount ÷ fromRate × toRate » from « × fromRate » (the inverted rate) and from a
	// 1:1 sum: 100.00 GBP at 0.85 GBP per EUR is 117.65 EUR, not 85.00 and not 100.00.
	it('converts 100.00 GBP to 117.65 EUR at 0.85', () => {
		expect(convertMinor(10_000, GBP, EUR, '0.85', '1')).toBe(11_765);
	});

	// Separates the exponent scaling from a cents-to-cents copy: 1000 yen at 160 per EUR is 6.25 EUR.
	it('scales across exponents, JPY (0) to EUR (2)', () => {
		expect(convertMinor(1_000, JPY, EUR, '160', '1')).toBe(625);
	});

	it('scales the other way, EUR to JPY', () => {
		expect(convertMinor(625, EUR, JPY, '1', '160')).toBe(1_000);
	});

	// The single value where half-up, half-even and truncation disagree: 0.05 EUR at 0.5 is 0.025
	// GBP, an exact half of a penny. Half away from zero gives 3, half-even 2, truncation 2.
	it('rounds an exact half away from zero, both signs', () => {
		expect(convertMinor(5, EUR, GBP, '1', '0.5')).toBe(3);
		expect(convertMinor(-5, EUR, GBP, '1', '0.5')).toBe(-3);
	});

	it('crosses through the anchor: USD to GBP with both legs', () => {
		// 100.00 USD at 1.10 per EUR is 90.909 EUR, at 0.85 GBP per EUR is 77.27 GBP.
		expect(convertMinor(10_000, USD, GBP, '1.1', '0.85')).toBe(7_727);
	});

	// Refused rather than clamped (AGENTS.md): a result a Number cannot hold exactly is no figure.
	it('returns null past Number.MAX_SAFE_INTEGER', () => {
		expect(convertMinor(10 ** 15, EUR, JPY, '1', '999999999')).toBeNull();
	});
});

describe('toBase (#1453): the one predicate every converter and every counter calls', () => {
	const rates: Rates = {
		member: [],
		reference: [rate('2026-11-02', 'GBP', '0.85'), rate('2026-11-02', 'USD', '1.1')]
	};

	it('is the identity for a row already in the base pair, with no rate at all', () => {
		expect(toBase(12_345, EUR, day('2026-11-02'), EUR, none)).toBe(12_345);
	});

	// #313 reproduction: the GBP row converts at its own date, never added at 1:1.
	it('converts a GBP row into a EUR base at its date', () => {
		expect(toBase(10_000, GBP, day('2026-11-02'), EUR, rates)).toBe(11_765);
	});

	it('is null when the row has no rate: never 1:1', () => {
		expect(toBase(10_000, GBP, day('2026-11-02'), EUR, none)).toBeNull();
	});

	// A rate published after the row did not exist on its date (rateOn never looks forward).
	it('is null for a row dated before every rate', () => {
		expect(toBase(10_000, GBP, day('2026-11-01'), EUR, rates)).toBeNull();
	});

	it('needs both legs when the base is not the anchor', () => {
		expect(toBase(10_000, USD, day('2026-11-02'), GBP, rates)).toBe(7_727);
		const onlyUsd: Rates = { member: [], reference: [rate('2026-11-02', 'USD', '1.1')] };
		expect(toBase(10_000, USD, day('2026-11-02'), GBP, onlyUsd)).toBeNull();
	});

	// The same code at another exponent is another unit (#1451): converted, not passed through.
	it('treats the same code at another exponent as foreign', () => {
		expect(toBase(1_000, { currency: 'EUR', exponent: 3 }, day('2026-11-02'), EUR, none)).toBe(100);
	});
});

describe('toBaseParts (#1453): converted parts add up to the converted parent', () => {
	const rates: Rates = { member: [], reference: [rate('2026-11-02', 'GBP', '0.85')] };

	// Converted one by one, 3.33 + 3.33 + 3.34 GBP give 3.92 + 3.92 + 3.93 = 11.77 EUR while the
	// parent 10.00 GBP is 11.76 EUR: a cent appears. Cumulative differences cannot make one.
	it('keeps the sum exactly, part by part', () => {
		const parts = toBaseParts([333, 333, 334], GBP, day('2026-11-02'), EUR, rates);
		expect(parts).not.toBeNull();
		expect(parts!.reduce((a, b) => a + b, 0)).toBe(
			toBase(1_000, GBP, day('2026-11-02'), EUR, rates)
		);
		expect(parts).toEqual([392, 392, 392]);
	});

	it('is null when the parent has no rate', () => {
		expect(toBaseParts([500, 500], GBP, day('2026-11-02'), EUR, none)).toBeNull();
	});

	it('passes base parts through untouched', () => {
		expect(toBaseParts([1, 2], EUR, day('2026-11-02'), EUR, none)).toEqual([1, 2]);
	});
});

// Security review F1 (ASVS V15.2.2): each lookup scanned every stored rate, so a member's ten years
// of rows against ten years of rates held the single Node process for seconds. The red side of this
// test is the unmemoised scan (about 10^8 comparisons); a search by halves over rates sorted once is not.
describe('toBase (#1453): the cost of a lookup does not grow with rows × rates', () => {
	it('converts 20 000 rows over 2 500 daily rates in under half a second', () => {
		const start = Date.UTC(2016, 0, 1);
		const reference = Array.from({ length: 2_500 }, (_, i) => ({
			date: new Date(start + i * 86_400_000),
			currency: 'GBP',
			rate: '0.85'
		}));
		const rates: Rates = { member: [], reference };
		const begun = performance.now();
		for (let i = 0; i < 20_000; i++) {
			toBase(10_000, GBP, new Date(start + (i % 2_500) * 86_400_000), EUR, rates);
		}
		expect(performance.now() - begun).toBeLessThan(500);
	});
});

// #1569 (ASVS v5.0.0-15.2.2, CWE-407): the rates screen and transfer proposals called the linear
// `rateOn` once per row, so a restored backup of 250k typed rates against thousands of rows held
// the event loop for every member. Red side: rows × rates element visits (~10^9 here).
describe('#1569: rate lookups for many rows do not scan every rate per row', () => {
	const start = Date.UTC(1500, 0, 1);
	const member: DatedRate[] = Array.from({ length: 200_000 }, (_, i) => ({
		date: new Date(start + i * 86_400_000),
		currency: 'USD',
		rate: '1.1'
	}));
	const rates: Rates = { member, reference: [] };
	const rows = Array.from({ length: 5_000 }, (_, i) => ({
		date: new Date(start + (200_000 - 5_000 + i) * 86_400_000),
		currency: 'USD'
	}));

	// #1910: one typed rate is asked for, not all of them.
	it('oldestWaiting: 5 000 covered rows ask for one typed rate', async () => {
		let asked = 0;
		const newest = async () => (asked++, rates.member[0]);
		expect((await oldestWaiting(rows, ['USD'], 'EUR', [], newest)).size).toBe(0);
		expect(asked).toBe(1);
	});

	it('rateLookupOf: 5 000 distinct days over 200 000 typed rates in under a second', () => {
		const lookup = rateLookupOf(rates);
		const begun = performance.now();
		for (const row of rows) lookup(row.date.toISOString().slice(0, 10), 'USD');
		expect(performance.now() - begun).toBeLessThan(1_000);
	});
});

describe('#1569: the searched lookups answer exactly what the linear rateOn answers', () => {
	const iso = fc
		.integer({ min: 0, max: 60 })
		.map((n) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000));
	const currency = fc.constantFrom('USD', 'GBP', 'EUR');
	const dated = fc.record({ date: iso, currency, rate: fc.constantFrom('0.5', '1.1', '2') });
	// One rate per (currency, date) per store, as the unique keys store them.
	const store = fc.uniqueArray(dated, {
		selector: (r) => `${r.currency}|${r.date.getTime()}`,
		maxLength: 40
	});

	it('rateLookupOf matches rateOn on every day and currency', () => {
		fc.assert(
			fc.property(store, store, iso, currency, (member, reference, date, code) => {
				const expected = rateOn(date, code, member, reference)?.rate ?? null;
				const lookup = rateLookupOf({ member, reference });
				expect(lookup(date.toISOString().slice(0, 10), code)).toBe(expected);
			})
		);
	});

	it('oldestWaiting matches a row-by-row rateOn scan', async () => {
		const row = fc.record({ date: iso, currency });
		await fc.assert(
			fc.asyncProperty(
				store,
				store,
				fc.array(row, { maxLength: 30 }),
				currency,
				async (member, reference, raw, base) => {
					const rows = [...raw].sort((a, b) => a.date.getTime() - b.date.getTime());
					const codes = ['USD', 'GBP'];
					const expected = new Map<string, Date>();
					for (const code of codes) {
						const first = rows.find(
							(r) =>
								(r.currency === code || code === base) && !rateOn(r.date, code, member, reference)
						);
						if (first) expected.set(code, first.date);
					}
					// What the store answers: the newest one dated on or before the day.
					const newest = async (code: string, date: Date) =>
						member
							.filter((r) => r.currency === code && r.date <= date)
							.sort((a, b) => b.date.getTime() - a.date.getTime())[0] ?? null;
					expect(await oldestWaiting(rows, codes, base, reference, newest)).toEqual(expected);
				}
			)
		);
	});
});
