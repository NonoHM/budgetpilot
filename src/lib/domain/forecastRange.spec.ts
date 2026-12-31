import { describe, expect, it } from 'vitest';
import { applyKindSign } from './transaction';
import {
	addCalendarMonths,
	epochToIso,
	toEpochDay,
	type ForecastInputTransaction
} from './forecast';
import type { DeclaredSchedule } from './scheduledTransactions';
import {
	computeMonthEndRange,
	forecastLookbackStart,
	rangeNeedsOlderPast,
	roundRangeOutward,
	timesInTen,
	type MonthEndRange
} from './forecastRange';

const TODAY = '2026-11-15';
const HORIZON = 15;

let nextId = 0;
const row = (date: string, label: string, signedCents: number): ForecastInputTransaction => ({
	id: `t${nextId++}`,
	date,
	label,
	// As an import stores it: no sign, the direction in `type` (#1820).
	amountCents: Math.abs(signedCents),
	type: signedCents > 0 ? 'income' : 'expense',
	category: signedCents > 0 ? 'Salary' : 'Home',
	nature: signedCents > 0 ? 'income' : 'spending'
});

/** A salary on the 5th and a rent on the 20th, for `months` months up to today: nothing to miss. */
function regular(months: number): ForecastInputTransaction[] {
	const rows: ForecastInputTransaction[] = [];
	for (let back = months; back >= 0; back--) {
		for (const [day, label, cents] of [
			[5, 'SALARY ACME', 200_000],
			[20, 'RENT AGENCY', -80_000]
		] as const) {
			const date = addCalendarMonths(TODAY, -back, day);
			if (date <= TODAY) rows.push(row(date, label, cents));
		}
	}
	return rows;
}

const projected = Array.from({ length: HORIZON + 1 }, () => 100_000);

const compute = (
	transactions: ForecastInputTransaction[],
	over: Partial<Parameters<typeof computeMonthEndRange>[0]> = {}
) =>
	computeMonthEndRange({
		transactions,
		schedules: [],
		todayIso: TODAY,
		projectedCents: projected,
		balanceBehindSince: null,
		...over
	});

const asRange = (result: MonthEndRange | null) => {
	if (result?.state !== 'range') throw new Error(`expected a range, got ${result?.state}`);
	return result;
};

describe('computeMonthEndRange', () => {
	it('spans the gaps between each replayed month and what really happened', () => {
		const result = asRange(
			compute([
				...regular(18),
				row('2026-03-25', 'DENTIST', -30_000),
				row('2026-07-28', 'REFUND', 12_000)
			])
		);
		expect(result.lowCents.at(-1)).toBe(70_000);
		expect(result.highCents.at(-1)).toBe(112_000);
		expect(result.months).toBe(12);
	});

	it('widens only from the day the gap appeared, counted from the end of the month', () => {
		const result = asRange(compute([...regular(18), row('2026-03-25', 'DENTIST', -30_000)]));
		// March replayed from the 16th, 15 days before its end: the 25th is its ninth day.
		expect(result.lowCents[8]).toBe(100_000);
		expect(result.lowCents[9]).toBe(70_000);
		expect(result.lowCents[0]).toBe(100_000);
		expect(result.lowCents).toHaveLength(HORIZON + 1);
	});

	it('leaves out what happened before the replayed day, already in the balance', () => {
		const result = compute([
			...regular(18),
			row('2026-03-16', 'DENTIST', -30_000),
			row('2026-08-30', 'PLUMBER', -500)
		]);
		expect(asRange(result).lowCents.at(-1)).toBe(99_500);
	});

	it('always holds the projected balance, even when every gap goes one way', () => {
		const extra = Array.from({ length: 12 }, (_, i) =>
			row(
				addCalendarMonths(TODAY, -i - 1, 27),
				`GIFT ${String.fromCharCode(97 + i).repeat(4)}`,
				9_000 + i * 2_000
			)
		);
		const result = asRange(compute([...regular(18), ...extra]));
		expect(result.lowCents.at(-1)).toBe(100_000);
		expect(result.highCents.at(-1)).toBeGreaterThan(100_000);
	});

	it('replays a month without a payment declared after it', () => {
		const late: DeclaredSchedule = {
			id: 's1',
			label: 'New lease',
			direction: 'expense',
			amountCents: 40_000,
			cadence: 'monthly',
			firstDate: '2025-01-25',
			createdDate: '2026-11-10'
		};
		const rows = [...regular(18), row('2026-08-30', 'PLUMBER', -500)];
		expect(asRange(compute(rows, { schedules: [late] })).highCents.at(-1)).toBe(100_000);
		// The same payment, known all along and never paid, is a gap of its amount.
		const known = { ...late, createdDate: '2025-01-01' };
		expect(asRange(compute(rows, { schedules: [known] })).highCents.at(-1)).toBe(140_000);
	});

	it.each([
		[8, 'too-few-months'],
		[9, 'range']
	])('needs six months with a past of their own: %i months of history give %s', (months, state) => {
		const rows = [...regular(months), row('2026-10-28', 'DENTIST', -30_000)];
		expect(compute(rows)?.state).toBe(state);
	});

	it('does not count a month whose movements were never imported', () => {
		// One old row, then nothing until August: only October has three known months before it, and an
		// empty month against an empty forecast is no proof of a good one.
		const rows = [
			row('2024-12-01', 'OLD', -500),
			...regular(18).filter((r) => r.date >= '2026-07-01'),
			row('2026-10-28', 'DENTIST', -30_000)
		];
		expect(compute(rows)).toEqual({ state: 'too-few-months' });
		// A hole of one month takes out that month and the three after it.
		const holed = regular(18).filter((r) => !r.date.startsWith('2026-02'));
		expect(asRange(compute([...holed, row('2026-10-28', 'DENTIST', -30_000)])).months).toBe(8);
	});

	it('does not take a hole in the history for a habit of silence', () => {
		const rows = regular(18).filter(
			(r) =>
				r.date <= '2026-10-20' && !r.date.startsWith('2026-02') && !r.date.startsWith('2026-03')
		);
		expect(compute(rows)).toEqual({ state: 'movements-behind', since: '2026-10-20' });
	});

	it('refuses to replay more than a page load can carry', () => {
		const many = Array.from({ length: 20_001 }, () => row('2026-11-14', 'SHOP', -100));
		expect(compute(many)).toEqual({ state: 'too-many-movements' });
		expect(compute(many.slice(1))).toEqual({ state: 'too-few-months' });
		const declared = Array.from({ length: 21 }, (_, i) => ({
			id: `s${i}`,
			label: `Bill ${i}`,
			direction: 'expense' as const,
			amountCents: 1_000,
			cadence: 'monthly' as const,
			firstDate: '2025-01-05',
			createdDate: '2025-01-01'
		}));
		expect(compute(many.slice(1), { schedules: declared })).toEqual({
			state: 'too-many-movements'
		});
	});

	it('gives one figure when the balance is older than the last movements', () => {
		expect(compute(regular(18), { balanceBehindSince: '2026-11-01' })).toEqual({
			state: 'balance-behind',
			since: '2026-11-01'
		});
	});

	it('gives one figure when the movements stopped for longer than they ever did', () => {
		const since = (day: string) => regular(18).filter((r) => r.date <= day);
		// The longest silence of this history is 20 July to 5 August, 16 days.
		expect(compute(since('2026-10-20'))).toEqual({
			state: 'movements-behind',
			since: '2026-10-20'
		});
		expect(compute(regular(18))?.state).not.toBe('movements-behind');
	});

	it('has nothing to say on the last day, nor when every month went as projected', () => {
		expect(
			compute(regular(18), { projectedCents: [100_000], balanceBehindSince: '2026-11-02' })
		).toBeNull();
		expect(compute(regular(18))).toBeNull();
	});

	it('keeps the projection inside, even when every month fell short of it', () => {
		const shops =
			'BAKER OPTICIAN GARAGE FLORIST DENTIST PLUMBER HOTEL CINEMA VET TAILOR MUSEUM ZOO';
		const short = shops
			.split(' ')
			.map((shop, i) => row(addCalendarMonths(TODAY, -i - 1, 25), shop, -5_000 - 1_700 * i));
		const result = asRange(compute([...regular(18), ...short]));
		expect(result.months).toBe(12);
		expect(result.highCents.at(-1)).toBe(100_000);
		expect(result.lowCents.at(-1)).toBe(100_000 - 23_700);
	});

	it('reads the direction from the type, as an import stores it', () => {
		const imported = row('2026-03-25', 'DENTIST', -30_000);
		expect(applyKindSign(imported.amountCents, 'expense')).toBe(-30_000);
		expect(asRange(compute([...regular(18), imported])).highCents.at(-1)).toBe(100_000);
	});
});

describe('rangeNeedsOlderPast', () => {
	// #1902: the page reads its second year only when this says so, so « no » must mean that the last
	// twelve months give the answer the whole two years would.
	const asked = (
		transactions: ForecastInputTransaction[],
		over: Partial<Parameters<typeof computeMonthEndRange>[0]> = {}
	) => {
		const input = {
			schedules: [],
			todayIso: TODAY,
			projectedCents: projected,
			balanceBehindSince: null,
			...over
		};
		const year = transactions.filter(({ date }) => date >= forecastLookbackStart(TODAY));
		return {
			needed: rangeNeedsOlderPast({ ...input, transactions: year }),
			fromYear: computeMonthEndRange({ ...input, transactions: year }),
			fromAll: computeMonthEndRange({ ...input, transactions })
		};
	};
	const many = (count: number, date: string) =>
		Array.from({ length: count }, () => row(date, 'SHOP', -100));

	it('asks for it to replay the past months', () => {
		const { needed, fromYear, fromAll } = asked([
			...regular(24),
			row('2026-03-25', 'DENTIST', -30_000)
		]);
		expect(needed).toBe(true);
		expect(fromYear).not.toEqual(fromAll);
	});

	it.each([
		['the balance is behind', regular(24), { balanceBehindSince: '2026-11-01' }, 'balance-behind'],
		['no day is left to project', regular(24), { projectedCents: [100_000] }, undefined],
		[
			'the last twelve months are past the limit',
			[...regular(24), ...many(20_001, TODAY)],
			{},
			'too-many-movements'
		]
	])('does without it when %s', (_name, transactions, over, state) => {
		const { needed, fromYear, fromAll } = asked(transactions, over);
		expect(needed).toBe(false);
		expect(fromYear).toEqual(fromAll);
		expect(fromAll?.state).toBe(state);
	});

	// Past the limit, but silent for 14 days: only an older silence as long says it is a habit.
	it('asks for it when only an older silence can tell whether the movements are behind', () => {
		const busy = [
			...many(20_001, '2026-11-01'),
			...Array.from({ length: 60 }, (_, back) =>
				row(epochToIso(toEpochDay('2026-11-01') - back * 6), 'SHOP', -100)
			)
		];
		const older = [row('2025-09-01', 'SHOP', -100), row('2025-09-20', 'SHOP', -100)];
		const { needed, fromYear, fromAll } = asked([...older, ...busy]);
		expect(fromYear?.state).toBe('movements-behind');
		expect(needed).toBe(true);
		expect(fromAll?.state).toBe('too-many-movements');
	});
});

describe('roundRangeOutward', () => {
	it.each([
		// width 430.00: tens
		[105_312, 148_377, 2, [105_000, 149_000]],
		// width 2,700: hundreds
		[-12_345, 257_655, 2, [-20_000, 260_000]],
		// width 9.99: whole units, never cents
		[10_050, 11_049, 2, [10_000, 11_100]],
		// yen has no cents
		[105_312, 148_377, 0, [105_000, 149_000]],
		// already round: nothing moves
		[105_000, 148_000, 2, [105_000, 148_000]]
	])('%i to %i with %i decimals', (low, high, exponent, expected) => {
		expect(roundRangeOutward(low, high, exponent)).toEqual(expected);
	});

	it('says zero, not minus zero, for a top bound just under it', () => {
		expect(Object.is(roundRangeOutward(-50_000, -30, 2)[1], 0)).toBe(true);
	});

	it('never cuts into the range, whatever its size', () => {
		for (let width = 1; width < 1e12; width = width * 7 + 3) {
			for (const low of [-987_654_321, -1, 0, 12_345]) {
				const [from, to] = roundRangeOutward(low, low + width, 2);
				expect(from).toBeLessThanOrEqual(low);
				expect(to).toBeGreaterThanOrEqual(low + width);
				expect(to - from).toBeLessThanOrEqual(width * 1.2 + 200);
			}
		}
	});
});

describe('timesInTen', () => {
	it('never promises more than (n - 1) / (n + 1)', () => {
		expect([6, 7, 8, 9, 10, 11, 12].map(timesInTen)).toEqual([7, 7, 7, 8, 8, 8, 8]);
	});
});

describe('the fixture', () => {
	it('spaces its months as a calendar does', () => {
		expect(epochToIso(toEpochDay(TODAY) - HORIZON)).toBe('2026-10-31');
	});
});
