import { describe, it, expect } from 'vitest';
import {
	impliedRate,
	pairRefusal,
	sentAndReceived,
	proposeTransferPairs,
	type PairLeg
} from './transferPair';

// #1189. `kind` is resolved by the caller through `resolveTransactionType`, never from the sign:
// an imported expense is stored as a positive magnitude.
function leg(id: string, over: Partial<PairLeg> = {}): PairLeg {
	return {
		id,
		accountId: 'checking',
		date: '2026-03-10',
		amountCents: 50000,
		kind: 'expense',
		currency: 'EUR',
		exponent: 2,
		transferPairId: null,
		splitCount: 0,
		...over
	};
}

describe('pairRefusal', () => {
	const out = leg('out');
	const into = leg('in', { accountId: 'savings', kind: 'income' });

	it('accepts two legs of opposite direction and equal magnitude on two accounts', () => {
		expect(pairRefusal(out, into)).toBeNull();
	});

	it('accepts two imported legs both stored positive, because direction comes from kind', () => {
		expect(pairRefusal(out, { ...into, amountCents: 50000 })).toBeNull();
	});

	it('accepts a manual expense stored negative against an imported income stored positive', () => {
		expect(pairRefusal({ ...out, amountCents: -50000 }, into)).toBeNull();
	});

	it('refuses two legs on the same account', () => {
		expect(pairRefusal(out, { ...into, accountId: 'checking' })).toBe('same-account');
	});

	it('refuses two legs of the same direction', () => {
		expect(pairRefusal(out, { ...into, kind: 'expense' })).toBe('same-direction');
	});

	it('refuses a magnitude one cent apart', () => {
		expect(pairRefusal(out, { ...into, amountCents: 50001 })).toBe('unequal-amount');
	});

	it('accepts two currencies: each leg keeps its own amount (#1455)', () => {
		expect(pairRefusal(out, { ...into, currency: 'USD' })).toBeNull();
	});

	// #1500: one currency at two exponents is compared by value, 50000 at 0 is not 500.00.
	it('refuses one currency at two exponents when the values differ', () => {
		expect(pairRefusal(out, { ...into, exponent: 0 })).toBe('unequal-amount');
	});

	it('refuses a leg already paired', () => {
		expect(pairRefusal(out, { ...into, transferPairId: 'other' })).toBe('already-paired');
	});

	it('refuses a split leg', () => {
		expect(pairRefusal({ ...out, splitCount: 2 }, into)).toBe('split');
	});

	it('refuses two zero amounts, which resolve to opposite directions by type alone', () => {
		expect(pairRefusal({ ...out, amountCents: 0 }, { ...into, amountCents: 0 })).toBe(
			'zero-amount'
		);
	});

	it('refuses a leg paired with itself', () => {
		expect(pairRefusal(out, out)).toBe('same-transaction');
	});
});

describe('proposeTransferPairs', () => {
	it('proposes the only candidate within the window, and counts the rest as none', () => {
		const result = proposeTransferPairs(
			[
				leg('out'),
				leg('in', { accountId: 'savings', kind: 'income', date: '2026-03-12' }),
				leg('lonely', { amountCents: 1234 })
			],
			3
		);
		expect(result).toEqual({ proposed: [['in', 'out']], ambiguous: [], none: ['lonely'] });
	});

	it('proposes on the boundary day and not one day past it', () => {
		const at = proposeTransferPairs(
			[leg('out'), leg('in', { accountId: 'savings', kind: 'income', date: '2026-03-13' })],
			3
		);
		expect(at.proposed).toEqual([['in', 'out']]);
		const past = proposeTransferPairs(
			[leg('out'), leg('in', { accountId: 'savings', kind: 'income', date: '2026-03-14' })],
			3
		);
		expect(past).toEqual({ proposed: [], ambiguous: [], none: ['in', 'out'] });
	});

	it('counts a window across a month end in days, not in calendar fields', () => {
		const result = proposeTransferPairs(
			[
				leg('out', { date: '2026-02-27' }),
				leg('in', { accountId: 'savings', kind: 'income', date: '2026-03-02' })
			],
			3
		);
		expect(result.proposed).toEqual([['in', 'out']]);
	});

	it('proposes nobody when one leg has two candidates, and marks all three ambiguous', () => {
		const result = proposeTransferPairs(
			[
				leg('out'),
				leg('in-a', { accountId: 'savings', kind: 'income' }),
				leg('in-b', { accountId: 'livret', kind: 'income' })
			],
			3
		);
		expect(result).toEqual({ proposed: [], ambiguous: ['in-a', 'in-b', 'out'], none: [] });
	});

	it('proposes two imported legs both stored positive', () => {
		const result = proposeTransferPairs(
			[leg('out', { amountCents: 50000 }), leg('in', { accountId: 'savings', kind: 'income' })],
			3
		);
		expect(result.proposed).toEqual([['in', 'out']]);
	});

	it('leaves out legs that are already paired or split, as candidates and as entries', () => {
		const result = proposeTransferPairs(
			[
				leg('out'),
				leg('in', { accountId: 'savings', kind: 'income' }),
				leg('paired', { accountId: 'livret', kind: 'income', transferPairId: 'x' }),
				leg('split', { accountId: 'livret', kind: 'income', splitCount: 2 })
			],
			3
		);
		expect(result).toEqual({ proposed: [['in', 'out']], ambiguous: [], none: [] });
	});

	it('keeps a same-currency pair at equal magnitude only, with no rate needed', () => {
		const result = proposeTransferPairs(
			[leg('out'), leg('in', { accountId: 'savings', kind: 'income', amountCents: 49_900 })],
			3,
			() => null
		);
		expect(result).toEqual({ proposed: [], ambiguous: [], none: ['in', 'out'] });
	});

	it('returns the same answer whatever order the legs arrive in', () => {
		const legs = [
			leg('out'),
			leg('in', { accountId: 'savings', kind: 'income', date: '2026-03-11' }),
			leg('out-2', { amountCents: 700, date: '2026-03-20' }),
			leg('in-2', { accountId: 'savings', kind: 'income', amountCents: 700, date: '2026-03-21' })
		];
		expect(proposeTransferPairs([...legs].reverse(), 3)).toEqual(proposeTransferPairs(legs, 3));
	});
});

// #1455: a transfer between two currencies is two legs, each in its own currency and amount.
describe('cross-currency pairs', () => {
	const out = leg('out', { amountCents: 10_000 });
	const usd = (amountCents: number, over: Partial<PairLeg> = {}) =>
		leg('in', { accountId: 'usd', kind: 'income', currency: 'USD', amountCents, ...over });
	// Units per 1 EUR, the way the ECB publishes them.
	const at =
		(rates: Record<string, string>) =>
		(_day: string, currency: string): string | null =>
			currency === 'EUR' ? '1' : (rates[currency] ?? null);

	it('links two legs in two currencies at any non-zero amounts: the member confirms', () => {
		expect(pairRefusal(out, usd(11_680))).toBeNull();
		expect(pairRefusal(out, usd(1))).toBeNull();
		expect(pairRefusal(out, usd(0))).toBe('zero-amount');
	});

	it('proposes −100 EUR and +116.80 USD the same day at 1.17, not at 1.40', () => {
		expect(proposeTransferPairs([out, usd(11_680)], 3, at({ USD: '1.17' })).proposed).toEqual([
			['in', 'out']
		]);
		expect(proposeTransferPairs([out, usd(11_680)], 3, at({ USD: '1.4' }))).toEqual({
			proposed: [],
			ambiguous: [],
			none: ['in', 'out']
		});
	});

	it('accepts exactly 5 % off the expected amount either way, and not one cent past it', () => {
		const rate = at({ USD: '1.17' });
		for (const cents of [11_115, 12_285]) {
			expect(proposeTransferPairs([out, usd(cents)], 3, rate).proposed).toHaveLength(1);
		}
		for (const cents of [11_114, 12_286]) {
			expect(proposeTransferPairs([out, usd(cents)], 3, rate).proposed).toHaveLength(0);
		}
	});

	it('proposes nothing across currencies without a rate, never 1:1', () => {
		expect(proposeTransferPairs([out, usd(10_000)], 3, at({})).none).toEqual(['in', 'out']);
		expect(proposeTransferPairs([out, usd(10_000)], 3).none).toEqual(['in', 'out']);
	});

	it("reads the rate on the outgoing leg's date", () => {
		const asked: string[] = [];
		proposeTransferPairs(
			[
				leg('out', { amountCents: 10_000, date: '2026-03-10' }),
				usd(11_700, { date: '2026-03-12' })
			],
			3,
			(day, currency) => {
				asked.push(`${day} ${currency}`);
				return currency === 'EUR' ? '1' : '1.17';
			}
		);
		expect(new Set(asked)).toEqual(new Set(['2026-03-10 EUR', '2026-03-10 USD']));
	});

	it('crosses two currencies that are not the euro, with their own exponents', () => {
		// 100 USD at 1.17 per EUR into JPY at 170 per EUR: 14 529.9 JPY expected.
		const dollars = leg('out', { currency: 'USD', amountCents: 10_000 });
		const yen = leg('in', {
			accountId: 'jpy',
			kind: 'income',
			currency: 'JPY',
			exponent: 0,
			amountCents: 14_400
		});
		const rate = at({ USD: '1.17', JPY: '170' });
		expect(proposeTransferPairs([dollars, yen], 3, rate).proposed).toEqual([['in', 'out']]);
	});

	it('lets an exact same-currency match outrank a cross-currency one', () => {
		const result = proposeTransferPairs(
			[
				out,
				usd(11_700),
				leg('eur-in', { accountId: 'savings', kind: 'income', amountCents: 10_000 })
			],
			3,
			at({ USD: '1.17' })
		);
		expect(result).toEqual({ proposed: [['eur-in', 'out']], ambiguous: ['in'], none: [] });
	});

	it('counts two cross-currency matches as two candidates', () => {
		const result = proposeTransferPairs(
			[out, usd(11_700), usd(11_600, { id: 'in-2', accountId: 'usd-2' })],
			3,
			at({ USD: '1.17' })
		);
		expect(result).toEqual({ proposed: [], ambiguous: ['in', 'in-2', 'out'], none: [] });
	});

	it('orders a linked pair from what left to what arrived, from the partner as the panel reads it', () => {
		const own = { amountCents: 11_680, currency: 'USD', exponent: 2 };
		// The partner's amount is signed by its direction (`loadTransferPartner`).
		const outgoingPartner = { amountCents: -10_000, currency: 'EUR', exponent: 2 };
		expect(sentAndReceived(own, outgoingPartner)).toEqual([
			{ amountCents: 10_000, currency: 'EUR', exponent: 2 },
			own
		]);
		const incomingPartner = { amountCents: 11_680, currency: 'USD', exponent: 2 };
		const ownOut = { amountCents: -10_000, currency: 'EUR', exponent: 2 };
		expect(sentAndReceived(ownOut, incomingPartner)).toEqual([
			{ amountCents: 10_000, currency: 'EUR', exponent: 2 },
			incomingPartner
		]);
	});

	it('states the implied rate as units received per unit sent', () => {
		expect(impliedRate(out, usd(11_680))).toBeCloseTo(1.168, 10);
		const yen = leg('in', { currency: 'JPY', exponent: 0, amountCents: 14_400 });
		expect(impliedRate(leg('o', { currency: 'USD', amountCents: 10_000 }), yen)).toBeCloseTo(
			144,
			10
		);
	});
});

// Security review 1455-code F1 (ASVS V15.2.2): the page load runs this on every open row, so one
// member's many rows must not hold the event loop. Same-currency legs are found by amount, not by
// scanning every leg of their days.
describe('proposer cost', () => {
	// The cost is counted in reads of a leg, not in seconds: a one-second limit went red on a CI
	// runner that was only slower (#1772). A scan of the other legs reads each one thousands of times.
	const MAX_READS_PER_LEG = 100;

	function readsPerLeg(legs: PairLeg[], rateFor?: (day: string, currency: string) => string) {
		let reads = 0;
		const watched = legs.map((plain) => {
			const copy = { ...plain };
			for (const field of ['accountId', 'date', 'amountCents', 'kind'] as const) {
				Object.defineProperty(copy, field, {
					enumerable: true,
					get() {
						reads += 1;
						return plain[field];
					}
				});
			}
			return copy;
		});
		proposeTransferPairs(watched, 31, rateFor);
		return reads / legs.length;
	}

	// Measured before the fix: 20 000 legs took 5.8 s, 6000 took 0.4 s.
	it('answers 20 000 open legs on one day, in one currency', () => {
		const legs = Array.from({ length: 20_000 }, (_, i) =>
			leg(`l${i}`, { amountCents: 1000 + i, kind: i % 2 ? 'income' : 'expense' })
		);
		expect(readsPerLeg(legs, () => '1')).toBeLessThan(MAX_READS_PER_LEG);
	}, 30_000);

	it('answers 10 000 legs in each of two currencies on one day', () => {
		const legs = Array.from({ length: 20_000 }, (_, i) =>
			leg(`l${i}`, {
				accountId: i % 2 ? 'usd' : 'eur',
				currency: i % 2 ? 'USD' : 'EUR',
				amountCents: 1000 + i * 50,
				kind: i % 4 < 2 ? 'income' : 'expense'
			})
		);
		expect(readsPerLeg(legs, (_day, currency) => (currency === 'EUR' ? '1' : '1.17'))).toBeLessThan(
			MAX_READS_PER_LEG
		);
	}, 30_000);

	it('answers 20 000 legs of one direction in two currencies on one day', () => {
		const legs = Array.from({ length: 20_000 }, (_, i) =>
			leg(`l${i}`, {
				accountId: i % 2 ? 'usd' : 'eur',
				currency: i % 2 ? 'USD' : 'EUR',
				amountCents: 1000 + i * 50
			})
		);
		expect(readsPerLeg(legs, (_day, currency) => (currency === 'EUR' ? '1' : '1.17'))).toBeLessThan(
			MAX_READS_PER_LEG
		);
	}, 30_000);

	it('skips the legs of another currency far outside the tolerance, without reading them', () => {
		const legs = Array.from({ length: 20_000 }, (_, i) =>
			i % 2
				? leg(`l${i}`, { accountId: 'usd', currency: 'USD', kind: 'income', amountCents: 1e9 + i })
				: leg(`l${i}`, { amountCents: 1000 + i })
		);
		expect(readsPerLeg(legs, (_day, currency) => (currency === 'EUR' ? '1' : '1.17'))).toBeLessThan(
			MAX_READS_PER_LEG
		);
	}, 30_000);

	// Pass 1455-fix-1 F1: one amount repeated over many days, the shape of a monthly saving.
	it('answers 20 000 legs of one amount over 2000 days', () => {
		const legs = Array.from({ length: 20_000 }, (_, i) =>
			leg(`l${i}`, {
				accountId: i % 2 ? 'b' : 'a',
				kind: i % 2 ? 'income' : 'expense',
				amountCents: 1000,
				date: new Date(Date.UTC(2020, 0, 1) + (i % 2000) * 86_400_000).toISOString().slice(0, 10)
			})
		);
		expect(readsPerLeg(legs, () => '1')).toBeLessThan(MAX_READS_PER_LEG);
	}, 60_000);

	// Pass 1455-fix-1 F3: legs of one direction in two currencies, all inside each other's range.
	it('answers 10 000 expenses in each of two currencies at matching amounts', () => {
		const legs = Array.from({ length: 20_000 }, (_, i) =>
			i % 2
				? leg(`l${i}`, { accountId: 'usd', currency: 'USD', amountCents: 1170 })
				: leg(`l${i}`, { amountCents: 1000 })
		);
		expect(readsPerLeg(legs, (_day, currency) => (currency === 'EUR' ? '1' : '1.17'))).toBeLessThan(
			MAX_READS_PER_LEG
		);
	}, 60_000);
});
