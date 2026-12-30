import { describe, expect, it } from 'vitest';
import { creationOrder, searchedText } from './longList';

describe('creationOrder', () => {
	// Past what is counted, sorting by date would read and sort every row of the table.
	it('follows the date while the rows are counted, and the ids past that', () => {
		expect(creationOrder(false, 'asc')).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
		expect(creationOrder(true, 'desc')).toEqual([{ id: 'desc' }]);
	});
});

describe('searchedText', () => {
	it('trims, lowers, bounds, and drops a NUL', () => {
		expect(searchedText('  Paul\0@Example.TEST ')).toBe('paul@example.test');
		expect(searchedText('a'.repeat(400))).toHaveLength(100);
		expect(searchedText(null)).toBe('');
	});
});
