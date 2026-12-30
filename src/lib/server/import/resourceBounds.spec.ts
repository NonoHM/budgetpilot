import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	CSV_RESOURCE_CEILING_MULTIPLE,
	resolveCsvColumnResourceCeiling,
	resolveCsvCellResourceCeiling,
	exceedsCsvProductLimit,
	exceedsCsvResourceCeiling,
	importFileMaxBytes,
	resolveImportMaxRows
} from './resourceBounds';
import { CSV_DEFAULT_MAX_COLUMNS, CSV_MAX_COLUMNS_CEILING } from './columnBounds';
import { SETTINGS } from '../env/settings';

const CSV_MAX_ROWS = SETTINGS.BP_IMPORT_MAX_ROWS.default;
afterEach(() => vi.unstubAllEnvs());

/**
 * THE ORDERING INVARIANT.
 *
 * The product limit and the resource ceiling are two different rules, not one rule with two
 * sentences. The product limit is user-facing and actionable; the ceiling exists so the oversized
 * array is never allocated and no real file reaches it. What they share is an ORDER: the ceiling
 * must sit strictly above the limit, or the ceiling starts refusing files the product says are
 * legal and the user meets the wrong sentence.
 *
 * This separates "the ceiling is above the limit" from "someone tuned one of the two numbers and
 * inverted them without noticing", which is the only way this can break and the reason the
 * assertion is a test rather than a comment.
 */
describe('the resource ceiling sits strictly above the product limit', () => {
	it('holds at the default column configuration', () => {
		expect(resolveCsvColumnResourceCeiling()).toBeGreaterThan(CSV_DEFAULT_MAX_COLUMNS);
		expect(resolveCsvCellResourceCeiling()).toBeGreaterThan(CSV_DEFAULT_MAX_COLUMNS * CSV_MAX_ROWS);
	});

	it('holds at the highest column count an operator may configure', () => {
		const previous = process.env.CSV_MAX_COLUMNS;
		process.env.CSV_MAX_COLUMNS = String(CSV_MAX_COLUMNS_CEILING);
		try {
			expect(resolveCsvColumnResourceCeiling()).toBeGreaterThan(CSV_MAX_COLUMNS_CEILING);
			expect(resolveCsvCellResourceCeiling()).toBeGreaterThan(
				CSV_MAX_COLUMNS_CEILING * CSV_MAX_ROWS
			);
		} finally {
			if (previous === undefined) delete process.env.CSV_MAX_COLUMNS;
			else process.env.CSV_MAX_COLUMNS = previous;
		}
	});

	it('holds at the lowest column count an operator may configure', () => {
		const previous = process.env.CSV_MAX_COLUMNS;
		process.env.CSV_MAX_COLUMNS = '1';
		try {
			expect(resolveCsvColumnResourceCeiling()).toBeGreaterThan(1);
			expect(resolveCsvCellResourceCeiling()).toBeGreaterThan(1 * CSV_MAX_ROWS);
		} finally {
			if (previous === undefined) delete process.env.CSV_MAX_COLUMNS;
			else process.env.CSV_MAX_COLUMNS = previous;
		}
	});

	// The multiple is what makes the ordering true BY CONSTRUCTION rather than by choosing two
	// numbers that happen to be ordered. A multiple of 1 or less would invert the rule silently.
	it('is built from a multiple greater than one, so the ordering cannot be configured away', () => {
		expect(CSV_RESOURCE_CEILING_MULTIPLE).toBeGreaterThan(1);
	});
});

/**
 * Separates "a file is over the ceiling" from "a file is merely over the product limit". The
 * second must NOT trip the ceiling: that is the whole point of the two being different rules.
 */
describe('exceedsCsvResourceCeiling', () => {
	it('says nothing about an ordinary statement', () => {
		expect(exceedsCsvResourceCeiling({ columns: 40, rows: 1000 })).toBe(false);
	});

	it('says nothing about a file that is over the PRODUCT limit but under the ceiling', () => {
		// Refused later by the parser cap, with the friendly sentence. Not the ceiling's business.
		expect(exceedsCsvResourceCeiling({ columns: CSV_DEFAULT_MAX_COLUMNS + 1, rows: 2000 })).toBe(
			false
		);
	});

	it('refuses the measured attack shape on its cell count', () => {
		expect(exceedsCsvResourceCeiling({ columns: 3000, rows: 100_000 })).toBe(true);
	});

	it('refuses a file whose column count alone is past the ceiling', () => {
		// The quadratic term is driven by columns, so columns are bounded on their own and not
		// only through the product.
		expect(exceedsCsvResourceCeiling({ columns: 60_000, rows: 4 })).toBe(true);
	});
});

/** #1738: one setting for the rows, and the file size follows it. */
describe('the rows of a statement, set by the operator', () => {
	const largest = SETTINGS.BP_IMPORT_MAX_ROWS.max;

	it('keeps 1,000 rows and 256,000 bytes when nothing is set', () => {
		vi.stubEnv('BP_IMPORT_MAX_ROWS', undefined);
		expect([resolveImportMaxRows(), importFileMaxBytes()]).toEqual([1_000, 256_000]);
	});

	it('moves the file size with the rows, so one never refuses what the other takes', () => {
		vi.stubEnv('BP_IMPORT_MAX_ROWS', '100');
		expect(importFileMaxBytes()).toBe(256_000);
		vi.stubEnv('BP_IMPORT_MAX_ROWS', '5000');
		expect(importFileMaxBytes()).toBe(1_280_000);
		expect(exceedsCsvProductLimit({ columns: 4, rows: 5_000 })).toBe(false);
		expect(exceedsCsvProductLimit({ columns: 4, rows: 5_001 })).toBe(true);
	});

	it('never lets the largest file cost more cells than 1,000 rows could, nor refuses a legal one', () => {
		for (const columns of [CSV_DEFAULT_MAX_COLUMNS, CSV_MAX_COLUMNS_CEILING]) {
			vi.stubEnv('CSV_MAX_COLUMNS', String(columns));
			vi.stubEnv('BP_IMPORT_MAX_ROWS', undefined);
			const today = resolveCsvCellResourceCeiling();
			vi.stubEnv('BP_IMPORT_MAX_ROWS', String(largest));
			expect(resolveCsvCellResourceCeiling()).toBe(today);
			expect(exceedsCsvResourceCeiling({ columns, rows: largest })).toBe(false);
		}
	});
});
