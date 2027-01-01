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
	colorName,
	customColors,
	parseGainColor,
	parseHexColor,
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

// #2052. A colour of the member's own is written into the page, so nothing but `#rrggbb` passes.
describe('a custom colour', () => {
	it.each([
		'#1a7f5',
		'#1a7f5a;',
		'#1A7F5A',
		'red',
		'1a7f5a',
		'#1a7f5a"><b>',
		'#1a7f5a\n',
		'custom'
	])('refuses %j from the cookie', (raw) => expect(parseGainColor(raw)).toBe('green'));

	it('reads a code as it is typed or pasted', () => {
		for (const typed of ['#1a7f5a', '1A7F5A', ' #1a7f5a '])
			expect(parseHexColor(typed)).toBe('#1a7f5a');
		expect(parseHexColor('#fa0')).toBe('#ffaa00');
		for (const typed of ['', '#', '#12', '#12345', 'green', '#1234567'])
			expect(parseHexColor(typed)).toBeNull();
	});

	it('is the only colour that reaches the style of the page', () => {
		expect(colorName('#1a7f5a')).toBe('custom');
		expect(colorName('blue')).toBe('blue');
		expect(customColors('blue', 'red')).toBe('');
		expect(customColors('#1a7f5a', 'red')).toBe('--gain:#1a7f5a');
		expect(customColors('#1a7f5a', '#c2410c')).toBe('--gain:#1a7f5a;--expense:#c2410c');
	});
});
