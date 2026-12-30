import { describe, expect, it } from 'vitest';
import {
	parseRate,
	planReferenceFetch,
	rateOn,
	readTypedRate,
	shownRate,
	type DatedRate
} from './exchangeRate';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const ecb = (iso: string, currency: string, rate: string): DatedRate => ({
	date: day(iso),
	currency,
	rate
});

describe('parseRate (#1452): the closed grammar every stored rate passes', () => {
	it.each(['1', '0.834', '173.61', '17589.61', '0.000001', '999999999.999999'])(
		'accepts %s as written',
		(text) => expect(parseRate(text)).toBe(text)
	);

	// Each one separates « stored as text the ECB or the member wrote » from « refused »: a zero or
	// negative rate would make a conversion divide by zero or flip a sign, an exponent or a comma is
	// a spelling the grammar does not read, and seven decimals is a precision nobody publishes.
	it.each([
		'0',
		'0.0',
		'0.000000',
		'-1.2',
		'+1.2',
		'1e3',
		'1,23',
		' 1.2',
		'1.2 ',
		'01.2',
		'1.',
		'.5',
		'1.1234567',
		'1000000000',
		'NaN',
		'Infinity',
		''
	])('refuses %j', (text) => expect(parseRate(text)).toBeNull());
});

describe('rateOn (#1452): the rate a conversion on one date uses', () => {
	it('reads Friday for a Sunday and says which date it used', () => {
		// 2026-11-27 is a Friday; the ECB publishes nothing on Saturday 28 and Sunday 29.
		const found = rateOn(day('2026-11-29'), 'GBP', [], [ecb('2026-11-27', 'GBP', '0.8340')]);
		expect(found).toEqual({ rate: '0.8340', date: day('2026-11-27'), source: 'ecb' });
	});

	it('never uses a rate dated after the date asked', () => {
		expect(rateOn(day('2026-11-26'), 'GBP', [], [ecb('2026-11-27', 'GBP', '0.8340')])).toBeNull();
	});

	it('the member rate wins over the ECB rate of the same date', () => {
		const found = rateOn(
			day('2026-11-27'),
			'GBP',
			[ecb('2026-11-27', 'GBP', '0.9')],
			[ecb('2026-11-27', 'GBP', '0.8340')]
		);
		expect(found).toEqual({ rate: '0.9', date: day('2026-11-27'), source: 'member' });
	});

	it('a newer ECB rate wins over an older member rate', () => {
		const found = rateOn(
			day('2026-11-27'),
			'GBP',
			[ecb('2026-11-20', 'GBP', '0.9')],
			[ecb('2026-11-27', 'GBP', '0.8340')]
		);
		expect(found?.source).toBe('ecb');
	});

	// Seven days is the boundary: the longest TARGET closure plus a weekend is four days, so an ECB
	// rate older than a week means the fetch stopped, and a stale rate shown as current is a false
	// figure. Day 7 is read, day 8 is not.
	it('reads an ECB rate exactly seven days old, and not one eight days old', () => {
		const rates = [ecb('2026-11-20', 'GBP', '0.8340')];
		expect(rateOn(day('2026-11-27'), 'GBP', [], rates)?.rate).toBe('0.8340');
		expect(rateOn(day('2026-11-28'), 'GBP', [], rates)).toBeNull();
	});

	// Contradiction pass 1452-note-1, F1: the age cap applied BEFORE the comparison let a typed rate
	// from 2024 win once the ECB rate turned eight days old, and show a two-year-old rate as
	// current. The newest rate wins first; only then is its age asked.
	it('a stale ECB rate is not replaced by an older member rate', () => {
		const found = rateOn(
			day('2026-12-03'),
			'GBP',
			[ecb('2024-03-01', 'GBP', '0.9')],
			[ecb('2026-11-25', 'GBP', '0.8340')]
		);
		expect(found).toBeNull();
	});

	it('a member rate applies from its date on, at any age', () => {
		const found = rateOn(day('2026-11-27'), 'XOF', [ecb('2020-01-01', 'XOF', '655.957')], []);
		expect(found).toEqual({ rate: '655.957', date: day('2020-01-01'), source: 'member' });
	});

	it('reads only the currency asked', () => {
		expect(rateOn(day('2026-11-27'), 'GBP', [], [ecb('2026-11-27', 'USD', '1.08')])).toBeNull();
	});

	it('EUR is 1 by definition, the anchor every ECB rate is quoted against', () => {
		expect(rateOn(day('2026-11-27'), 'EUR', [], [])).toEqual({
			rate: '1',
			date: day('2026-11-27'),
			source: 'identity'
		});
	});

	it('no rate is null, never 1', () => {
		expect(rateOn(day('2026-11-27'), 'GBP', [], [])).toBeNull();
	});
});

describe('planReferenceFetch (#1452): which ECB file one run asks for', () => {
	const today = day('2026-12-03');

	it('asks for the history file when nothing is stored', () => {
		expect(planReferenceFetch(day('2025-01-10'), null, today)).toBe('hist');
	});

	it('asks for the 90-day file when nothing is stored and the oldest need is recent', () => {
		expect(planReferenceFetch(day('2026-11-01'), null, today)).toBe('90d');
	});

	it('asks for the history file when the oldest need is before the first stored date', () => {
		const stored = { first: day('2026-09-01'), last: day('2026-12-02') };
		expect(planReferenceFetch(day('2026-01-05'), stored, today)).toBe('hist');
	});

	// The daily file holds ONE day, so it is asked for only when that day is the single one
	// missing: Tuesday stored on a Thursday would leave Wednesday out for good.
	it('asks for the daily file only when the one missing weekday is today', () => {
		const stored = { first: day('2025-01-01'), last: day('2026-12-02') };
		expect(planReferenceFetch(day('2025-01-10'), stored, today)).toBe('daily');
		const twoMissing = { first: day('2025-01-01'), last: day('2026-12-01') };
		expect(planReferenceFetch(day('2025-01-10'), twoMissing, today)).toBe('90d');
	});

	it('asks for nothing on a Sunday when Friday is stored', () => {
		const stored = { first: day('2025-01-01'), last: day('2026-11-27') };
		expect(planReferenceFetch(day('2025-01-10'), stored, day('2026-11-29'))).toBe('none');
	});

	it('asks for the daily file on a Monday when Friday is stored', () => {
		const stored = { first: day('2025-01-01'), last: day('2026-11-27') };
		expect(planReferenceFetch(day('2025-01-10'), stored, day('2026-11-30'))).toBe('daily');
	});

	it('asks for the 90-day file when the gap is longer than the daily file covers', () => {
		const stored = { first: day('2025-01-01'), last: day('2026-11-01') };
		expect(planReferenceFetch(day('2025-01-10'), stored, today)).toBe('90d');
	});

	it('asks for the history file when the gap is longer than 90 days', () => {
		const stored = { first: day('2024-01-01'), last: day('2025-06-01') };
		expect(planReferenceFetch(day('2024-01-10'), stored, today)).toBe('hist');
	});

	// A history run stores from a week before the need, so its first stored weekday can sit after
	// that week's start: asking again would download 8 MB every hour for nothing.
	it('does not ask for history again once the need is covered', () => {
		const stored = { first: day('2025-01-06'), last: today };
		expect(planReferenceFetch(day('2025-01-10'), stored, today)).toBe('none');
	});

	it('does not ask for history older than the first ECB rate', () => {
		const stored = { first: day('1999-01-04'), last: today };
		expect(planReferenceFetch(day('1998-06-01'), stored, today)).toBe('none');
	});

	it('asks for nothing when today is stored', () => {
		const stored = { first: day('2025-01-01'), last: today };
		expect(planReferenceFetch(day('2025-01-10'), stored, today)).toBe('none');
	});
});

// Design critique of the rates screen: a French keypad offers a comma. Where the reader's locale
// writes the decimal with a comma, one comma and no dot is that decimal; anywhere else a comma could
// be a thousands separator ("1,500" won for 1 EUR), so it is refused, never guessed.
describe('readTypedRate (#1452): what a member typed, read in their locale', () => {
	it.each([
		['0,8612', 'fr', '0.8612'],
		['0.8612', 'fr', '0.8612'],
		['1500', 'en', '1500'],
		['0.8612', 'en', '0.8612']
	])('reads %s in %s as %s', (text, locale, rate) => {
		expect(readTypedRate(text, locale)).toBe(rate);
	});

	it.each([
		['1,500', 'en'],
		['1.500,5', 'fr'],
		['1,500,5', 'fr'],
		['0,0', 'fr']
	])('refuses %s in %s', (text, locale) => {
		expect(readTypedRate(text, locale)).toBeNull();
	});
});

describe('shownRate (#1910)', () => {
	it.each(['en', 'fr'])('shows a stored rate as %s reads it back', (locale) => {
		expect(readTypedRate(shownRate('1.0800', locale), locale)).toBe('1.0800');
	});
	it('writes the decimal comma in French', () => {
		expect(shownRate('655.957', 'fr')).toBe('655,957');
		expect(shownRate('655.957', 'en')).toBe('655.957');
	});
});
