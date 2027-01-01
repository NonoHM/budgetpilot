import { describe, expect, it } from 'vitest';
import {
	DEFAULT_EXPENSE_COLOR,
	DEFAULT_GAIN_COLOR,
	DEFAULT_PRIMARY_LOOK,
	DEFAULT_THEME,
	EXPENSE_COLORS,
	GAIN_COLORS,
	PRIMARY_LOOKS,
	THEMES,
	parsePrimaryLook,
	parseTheme
} from './appearance';

// #1237. The look is read from a cookie the browser posts, so it is a claim: anything outside the
// closed list must fall back to the default rather than reach the page (ASVS v5.0.0-2.2.1).
describe('parsePrimaryLook', () => {
	it('keeps each listed look', () => {
		expect.assertions(PRIMARY_LOOKS.length);
		for (const look of PRIMARY_LOOKS) expect(parsePrimaryLook(look)).toBe(look);
	});

	it('lists exactly lime and classic, lime first and the default', () => {
		expect(PRIMARY_LOOKS).toEqual(['lime', 'classic']);
		expect(DEFAULT_PRIMARY_LOOK).toBe('lime');
	});

	it.each([undefined, null, '', 'Classic', ' classic', 'classic ', 'black', '"><script>', 'lime;'])(
		'falls back to lime for %j',
		(raw) => {
			expect(parsePrimaryLook(raw)).toBe('lime');
		}
	);
});

// #1462. The theme rides the same way: a cookie claim, parsed against a closed list.
describe('parseTheme', () => {
	it('lists system, light and dark, system first and the default', () => {
		expect(THEMES).toEqual(['system', 'light', 'dark']);
		expect(DEFAULT_THEME).toBe('system');
	});

	it('keeps each listed theme', () => {
		expect.assertions(THEMES.length);
		for (const theme of THEMES) expect(parseTheme(theme)).toBe(theme);
	});

	it.each([undefined, null, '', 'Dark', ' dark', 'dark ', 'black', '"><script>', 'light;'])(
		'falls back to system for %j',
		(raw) => {
			expect(parseTheme(raw)).toBe('system');
		}
	);
});

// #2052. Red and green are the defaults a reader expects, so they come first.
it('lists the colours of money, the default first', () => {
	expect(GAIN_COLORS[0]).toBe(DEFAULT_GAIN_COLOR);
	expect(EXPENSE_COLORS[0]).toBe(DEFAULT_EXPENSE_COLOR);
});
