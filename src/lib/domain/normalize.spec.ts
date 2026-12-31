import { describe, expect, it } from 'vitest';
import { highlightMatchSegments, normalizeForMatch } from './normalize';

describe('normalizeForMatch', () => {
	it('strips accents, folds case and trims', () => {
		expect(normalizeForMatch('  Café Clients  ')).toBe('cafe clients');
	});

	it('takes a time in proportion to the text, however many accents one letter carries', () => {
		const accents = '\u0301\u0316'.repeat(40_000);
		const started = performance.now();
		expect(normalizeForMatch(`E${accents}`)).toBe('e');
		expect(normalizeForMatch(`${accents}É`)).toBe('e');
		// Marks it keeps, which are put in order all the same.
		expect(normalizeForMatch('\u05b0\u0591'.repeat(40_000))).toHaveLength(80_000);
		expect(performance.now() - started).toBeLessThan(1000);
	});

	it('gives a long text the same key as before', () => {
		const text = 'Ça é\u0316\u0301 ש\u05b0\u0591 각 食費 '.repeat(200);
		const before = text
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase()
			.trim();
		expect(normalizeForMatch(text)).toBe(before);
	});
});

describe('highlightMatchSegments', () => {
	it('returns a single unmatched segment when the query is empty', () => {
		expect(highlightMatchSegments('Portugal', '')).toEqual([{ text: 'Portugal', matched: false }]);
	});

	it('returns a single unmatched segment when nothing matches', () => {
		expect(highlightMatchSegments('Portugal', 'xyz')).toEqual([
			{ text: 'Portugal', matched: false }
		]);
	});

	it('bolds a prefix match', () => {
		expect(highlightMatchSegments('Portugal', 'Port')).toEqual([
			{ text: 'Port', matched: true },
			{ text: 'ugal', matched: false }
		]);
	});

	it('bolds a match anywhere in the string, not only a prefix', () => {
		expect(highlightMatchSegments('Portugal', 'ugal')).toEqual([
			{ text: 'Port', matched: false },
			{ text: 'ugal', matched: true }
		]);
	});

	it('bolds a match in the middle, producing three segments', () => {
		expect(highlightMatchSegments('Remboursement Paul', 'sement')).toEqual([
			{ text: 'Rembour', matched: false },
			{ text: 'sement', matched: true },
			{ text: ' Paul', matched: false }
		]);
	});

	it('matches case- and accent-insensitively while preserving the original casing/accents in the output', () => {
		expect(highlightMatchSegments('Café clients', 'cafe')).toEqual([
			{ text: 'Café', matched: true },
			{ text: ' clients', matched: false }
		]);
	});
});
