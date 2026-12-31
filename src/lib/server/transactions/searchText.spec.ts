import { describe, expect, it } from 'vitest';
import { foldForSearch } from './searchText';

describe('foldForSearch', () => {
	it('folds accents, capitals and outer spaces', () => {
		expect(foldForSearch('  Café DÉJÀ ')).toBe('cafe deja');
	});

	it('leaves nothing that LIKE reads as a pattern', () => {
		expect(foldForSearch('100%_a\\b')).toBe('100\uE000\uE001a\uE002b');
	});
});
