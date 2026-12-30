import { describe, expect, it } from 'vitest';
import { parseTableSort, pressedSort, sortParam, type TableSortRules } from './tableSort';

const rules: TableSortRules<'date' | 'amount'> = {
	first: { date: 'desc', amount: 'asc' },
	rest: { key: 'date', dir: 'desc' }
};

describe('parseTableSort', () => {
	it('reads a column and a direction', () => {
		expect(parseTableSort('amount:desc', rules)).toEqual({ key: 'amount', dir: 'desc' });
		expect(parseTableSort('date:asc', rules)).toEqual({ key: 'date', dir: 'asc' });
	});

	// The address is typed by anyone: each value separates « known » from one way of being unknown.
	it.each([
		null,
		'',
		'amount',
		'amount:up',
		'label:asc',
		'amount:asc:x',
		'toString:asc',
		' amount:asc'
	])('falls back to the resting order for %j', (raw) => {
		expect(parseTableSort(raw, rules)).toEqual({ key: 'date', dir: 'desc' });
	});
});

describe('sortParam', () => {
	it('leaves the resting order out of the address', () => {
		expect(sortParam({ key: 'date', dir: 'desc' }, rules)).toBe('');
		expect(sortParam({ key: 'date', dir: 'asc' }, rules)).toBe('date:asc');
		expect(sortParam({ key: 'amount', dir: 'desc' }, rules)).toBe('amount:desc');
	});
});

describe('pressedSort', () => {
	it('starts another column in its own first direction', () => {
		expect(pressedSort({ key: 'date', dir: 'desc' }, 'amount', rules)).toEqual({
			key: 'amount',
			dir: 'asc'
		});
		expect(pressedSort({ key: 'amount', dir: 'asc' }, 'date', rules)).toEqual({
			key: 'date',
			dir: 'desc'
		});
	});

	it('turns the sorted column around, and back', () => {
		expect(pressedSort({ key: 'amount', dir: 'asc' }, 'amount', rules).dir).toBe('desc');
		expect(pressedSort({ key: 'amount', dir: 'desc' }, 'amount', rules).dir).toBe('asc');
	});
});
