import { describe, expect, it } from 'vitest';
import {
	formatMonthRange,
	formatReadingDate,
	formatShortDate,
	formatShortRange,
	formatMoment
} from './dateFormat';

/**
 * The FIRST tests this module has had, which is why the file is new rather than extended.
 *
 * `formatShortDate` and `formatMonthLabel` are exercised only through four callers' own specs. That
 * is left alone here: adding coverage for them is a separate change, and this file covers the one
 * function whose contract differs from theirs on purpose.
 */
describe('formatReadingDate', () => {
	/**
	 * Separates « a converted date a user can check against their statement » from
	 * `formatShortDate`'s display form, which abbreviates the month and SUPPRESSES the year in the
	 * current year. The reading pair exists so someone can verify that `03/04/2026` really became
	 * 3 April, and an abbreviated, year-less date cannot be checked against anything.
	 */
	it('writes the month in full and always shows the year', () => {
		expect.assertions(2);
		expect(formatReadingDate('2026-04-03', 'fr-FR')).toBe('3 avril 2026');
		expect(formatReadingDate('2026-04-03', 'en-GB')).toBe('3 April 2026');
	});

	/**
	 * Separates « the day the file names » from « that day shifted by the reader's own timezone ».
	 *
	 * `formatShortDate` pinned no zone until #1021, which found a stated date one day off for a
	 * reader west of Greenwich (its own test is below). On a conversion the user
	 * is being asked to CONFIRM it is the whole question: a reader west of Greenwich would be shown
	 * 2 April for a row the import stored as the 3rd, and would confirm a reading against a date the
	 * application never used.
	 *
	 * ## THE ZONE IS SET INSIDE THE TEST, AND WITHOUT THAT THIS TEST CANNOT FAIL
	 *
	 * Written first as an assertion under the runner's own zone, it passed with the UTC pin REMOVED.
	 * This machine and CI both run east of Greenwich, where UTC midnight is the same calendar day
	 * locally, so an unpinned formatter is indistinguishable from a pinned one and the test was
	 * asserting nothing. Node re-reads `process.env.TZ` when it is assigned, so the zone is moved to
	 * one where the two answers differ, which is the only arrangement in which this can redden.
	 *
	 * Restored in a `finally`: a test that leaves the process in another zone changes every test
	 * that runs after it, which is this repository's recorded clock-pinning failure with a different
	 * global.
	 */
	it('names the file own day even for a reader west of Greenwich', () => {
		expect.assertions(2);
		const original = process.env.TZ;
		try {
			process.env.TZ = 'Pacific/Honolulu';

			// The planted positive: an unpinned formatter over the same instant really does move in
			// this zone, so a green below is the pin working rather than the zone never shifting.
			const unpinned = new Date('2026-04-03T00:00:00.000Z').toLocaleDateString('fr-FR', {
				day: 'numeric',
				month: 'long',
				year: 'numeric'
			});
			expect(unpinned).toBe('2 avril 2026');

			expect(formatReadingDate('2026-04-03', 'fr-FR')).toBe('3 avril 2026');
		} finally {
			process.env.TZ = original;
		}
	});

	/**
	 * Separates « the year is always present » from « it is present because the fixture is not this
	 * year ». `formatShortDate` decides that by reading the CLOCK, so a test written in 2026 against
	 * a 2026 date proves nothing about a 2027 reader. This one asserts a date in the current year,
	 * where the short formatter would drop the year and this one must not.
	 */
	it('shows the year even for a date in the current year', () => {
		expect.assertions(1);
		const thisYear = new Date().getUTCFullYear();
		expect(formatReadingDate(`${thisYear}-04-03`, 'fr-FR')).toBe(`3 avril ${thisYear}`);
	});
});

describe('formatShortDate', () => {
	// #1021: the Insights card and Upcoming bills state a charge's date as a fact (« charged on
	// Nov 5 »), so a reader west of Greenwich must see the day the row holds, not the day before.
	// The zone is moved inside the test (Node re-reads TZ on assignment) and restored in a finally,
	// the arrangement in which an unpinned formatter reddens, as formatReadingDate's test records.
	it('names the row own day for a reader west of Greenwich', () => {
		expect.assertions(3);
		const original = process.env.TZ;
		const year = new Date().getUTCFullYear();
		try {
			process.env.TZ = 'Pacific/Honolulu';
			const unpinned = new Date(`${year}-11-05T00:00:00.000Z`).toLocaleDateString('en-US', {
				day: 'numeric',
				month: 'short'
			});
			expect(unpinned).toBe('Nov 4');

			expect(formatShortDate(`${year}-11-05`, 'en-US')).toBe('Nov 5');
			expect(formatShortDate(`${year}-11-05`, 'fr-FR')).toBe('5 nov.');
		} finally {
			if (original === undefined) delete process.env.TZ;
			else process.env.TZ = original;
		}
	});
});

describe('formatShortRange', () => {
	// Which spaces go around the dash is the engine's data, and Node's and the browser's differ.
	const range = (from: string, to: string) =>
		formatShortRange(from, to, 'en-GB').replace(/\s*–\s*/, '–');
	const year = new Date().getUTCFullYear();

	it('names the month once within it, and the year only when it is not this one', () => {
		expect([
			range(`${year}-03-07`, `${year}-03-13`),
			range(`${year - 1}-12-29`, `${year}-01-04`)
		]).toEqual([`7–13 Mar`, `29 Dec ${year - 1}–4 Jan ${year}`]);
	});

	it('keeps the days it was given west of Greenwich', () => {
		const before = process.env.TZ;
		process.env.TZ = 'America/New_York';
		try {
			expect(range(`${year}-03-07`, `${year}-03-13`)).toBe('7–13 Mar');
		} finally {
			if (before === undefined) delete process.env.TZ;
			else process.env.TZ = before;
		}
	});
});

describe('formatMonthRange (#1787)', () => {
	it('names one month alone, and the year once unless it changes', () => {
		expect(formatMonthRange('2026-11', '2026-11', 'fr')).toBe('novembre 2026');
		expect(formatMonthRange('2026-09', '2026-11', 'fr')).toMatch(/^septembre\s–\snovembre 2026$/);
		expect(formatMonthRange('2025-11', '2026-01', 'en')).toMatch(
			/^November 2025\s–\sJanuary 2026$/
		);
	});
});

describe('formatShortDate', () => {
	it('names another year, unless the reader already has it', () => {
		expect(formatShortDate('2031-01-05', 'en-US')).toBe('Jan 5, 2031');
		expect(formatShortDate('2031-01-05', 'en-US', true)).toBe('Jan 5');
	});
});

describe('formatMoment', () => {
	const thisYear = new Date().getFullYear();

	it('gives the day and the time, on the clock of the reader', () => {
		expect(formatMoment(new Date(thisYear, 11, 24, 9, 30), 'fr')).toBe('24 déc., 09:30');
		expect(formatMoment(new Date(thisYear, 11, 24, 9, 30), 'fr', 'day')).toBe('24 déc.');
		expect(formatMoment(new Date(thisYear, 11, 24, 9, 30), 'en')).toMatch(/^Dec 24, 9:30\sAM$/);
	});

	it('gives the year of another year only', () => {
		expect(formatMoment(new Date(2021, 11, 24, 9, 30), 'fr')).toBe('24 déc. 2021, 09:30');
		expect(formatMoment(new Date(2021, 11, 24, 9, 30), 'fr', 'day')).toBe('24 déc. 2021');
	});
});
