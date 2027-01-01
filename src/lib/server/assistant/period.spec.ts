import { describe, expect, it } from 'vitest';
import { comparable, monthsIn, periodBefore, readPeriod } from './period';

const TODAY = '2027-01-15';
const days = (asked: string, today = TODAY) => {
	const period = readPeriod(asked, today);
	return period && `${period.from} ${period.to}${period.running ? ' running' : ''}`;
};

describe('the periods a model may ask for (#1995)', () => {
	it.each([
		['2026-11', '2026-11-01 2026-11-30'],
		['2024-02', '2024-02-01 2024-02-29'],
		['2026', '2026-01-01 2026-12-31'],
		['2026-03..2026-06', '2026-03-01 2026-06-30'],
		['2025..2026', '2025-01-01 2026-12-31'],
		['since 2026-11', '2026-11-01 2027-01-31 running'],
		['since 2025', '2025-01-01 2027-01-31 running'],
		['this_month', '2027-01-01 2027-01-31 running'],
		['last_month', '2026-12-01 2026-12-31'],
		['this_year', '2027-01-01 2027-12-31 running'],
		['last_year', '2026-01-01 2026-12-31']
	])('%s', (asked, expected) => expect(days(asked)).toBe(expected));

	it('is over the day after its last day, not on it', () => {
		expect(days('2027-01', '2027-01-31')).toMatch(/running$/);
		expect(days('2027-01', '2027-02-01')).not.toMatch(/running$/);
	});

	it.each([
		'2026-13',
		'2026-06..2026-03',
		'since',
		'since 2027-02',
		'since 2026-01..2026-02',
		'2026-01..2026-02..2026-03',
		'2016..2026',
		'0000',
		'november',
		'',
		'2026-11-01',
		'2026-11 OR 1=1'
	])('refuses %j', (asked) => expect(readPeriod(asked, TODAY)).toBeNull());
});

describe('the two sides of a comparison', () => {
	const compare = (a: string, b: string, today = TODAY) =>
		comparable(readPeriod(a, today)!, readPeriod(b, today)!, today).map(({ from, to }) => [
			from,
			to
		]);

	it('sets a running month against the same days of the other, whichever is named first', () => {
		const pair = [
			['2027-01-01', '2027-01-15'],
			['2026-12-01', '2026-12-15']
		];
		expect(compare('2027-01', '2026-12')).toEqual(pair);
		expect(compare('2026-12', '2027-01')).toEqual(pair.toReversed());
	});

	it('sets a running year against the same days of the one before, and a year against no month', () => {
		expect(compare('2027', '2026')).toEqual([
			['2027-01-01', '2027-01-15'],
			['2026-01-01', '2026-01-15']
		]);
		expect(compare('2027', '2026', '2027-06-30')[1]).toEqual(['2026-01-01', '2026-06-30']);
		expect(compare('2027-01', '2026')[1]).toEqual(['2026-01-01', '2026-12-31']);
	});

	it('compares whole a month that has not begun', () => {
		const february = ['2027-02-01', '2027-02-28'];
		expect(compare('2027-02', '2026-12')).toEqual([february, ['2026-12-01', '2026-12-31']]);
		expect(compare('2027-01', '2027-02')).toEqual([['2027-01-01', '2027-01-31'], february]);
	});

	it('stops at the end of a shorter month', () => {
		expect(compare('2027-03', '2027-02', '2027-03-30')[1]).toEqual(['2027-02-01', '2027-02-28']);
	});

	it('compares whole months once both are over, and on the last day of one', () => {
		expect(compare('2027-02', '2027-01', '2027-02-28')[1]).toEqual(['2027-01-01', '2027-01-31']);
		expect(compare('2026-12', '2026-11')[0]).toEqual(['2026-12-01', '2026-12-31']);
		expect(compare('2027-01', '2026-12', '2027-01-31')[1]).toEqual(['2026-12-01', '2026-12-31']);
	});
});

describe('the period before', () => {
	const before = (asked: string) => {
		const { from, to } = periodBefore(readPeriod(asked, TODAY)!, TODAY)!;
		return [from, to];
	};
	it('is as many months, just before', () => {
		expect(before('2027-01')).toEqual(['2026-12-01', '2026-12-31']);
		expect(before('2026-02..2026-03')).toEqual(['2025-12-01', '2026-01-31']);
		expect(before('2026')).toEqual(['2025-01-01', '2025-12-31']);
	});
	it('is none past the first year a row can hold', () => {
		const first = { from: '0001-01-01', to: '0001-01-31', running: false };
		expect(periodBefore(first, TODAY)).toBeNull();
	});
	it('names every month of a period', () => {
		expect(monthsIn(readPeriod('2026-11..2027-02', TODAY)!)).toEqual([
			'2026-11',
			'2026-12',
			'2027-01',
			'2027-02'
		]);
	});
});
