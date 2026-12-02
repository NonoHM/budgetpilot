import { describe, expect, it } from 'vitest';
import { DEFAULT_PRIMARY_LOOK, PRIMARY_LOOKS, parsePrimaryLook } from './appearance';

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
