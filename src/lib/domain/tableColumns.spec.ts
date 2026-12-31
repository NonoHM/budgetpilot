import { describe, expect, it } from 'vitest';
import {
	atRest,
	columnsCookie,
	hideColumn,
	parseColumns,
	placeColumn,
	restingColumns,
	showColumn,
	stepColumn,
	type ColumnRules
} from './tableColumns';
import { TRANSACTION_COLUMNS } from './transactionColumns';

type Key = 'day' | 'name' | 'kind' | 'shop' | 'price';
const RULES: ColumnRules<Key> = {
	cookie: 'bp-columns-test',
	all: ['day', 'name', 'kind', 'shop', 'price'],
	fixed: ['name', 'price'],
	extra: ['shop']
};
const REST: Key[] = ['day', 'name', 'kind', 'price'];

describe('parseColumns', () => {
	it('keeps the order and the choice', () => {
		expect(parseColumns('price.shop.name', RULES)).toEqual(['price', 'shop', 'name']);
	});

	it.each([undefined, '', '.', 'nope', 'NAME', '__proto__.constructor', '%00'])(
		'reads %j as the table at rest',
		(raw) => {
			expect(parseColumns(raw, RULES)).toEqual(REST);
		}
	);

	it('drops what it does not know and a second mention', () => {
		expect(parseColumns('price.nope.name.price', RULES)).toEqual(['price', 'name']);
	});

	it('brings back a fixed column that is missing, where it stands at rest', () => {
		expect(parseColumns('kind.day', RULES)).toEqual(['kind', 'price', 'day', 'name']);
	});
});

describe('columnsCookie', () => {
	it.each([[['price', 'name']], [['day', 'shop', 'price', 'name']]] as Key[][][])(
		'is read back as it was written: %j',
		(shown) => {
			const value = columnsCookie(shown, RULES, true).match(/^bp-columns-test=([^;]*); .*secure$/);
			expect(parseColumns(value![1], RULES)).toEqual(shown);
		}
	);

	it('keeps nothing of a table at rest', () => {
		expect(columnsCookie(REST, RULES, false)).toMatch(/^bp-columns-test=; path=\//);
	});
});

describe('moves', () => {
	it('shows a column after the one it follows at rest, wherever that one is now', () => {
		expect(showColumn(['price', 'kind', 'name'], 'shop', RULES)).toEqual([
			'price',
			'kind',
			'shop',
			'name'
		]);
		expect(showColumn(['price', 'name'], 'day', RULES)).toEqual(['day', 'price', 'name']);
		expect(showColumn(REST, 'kind', RULES)).toEqual(REST);
	});

	it('hides a column, never a fixed one', () => {
		expect(hideColumn(REST, 'kind', RULES)).toEqual(['day', 'name', 'price']);
		expect(hideColumn(REST, 'price', RULES)).toEqual(REST);
	});

	it('places a column at an index counted without it', () => {
		expect(placeColumn(REST, 'day', 1)).toEqual(['name', 'day', 'kind', 'price']);
		expect(placeColumn(REST, 'price', 0)).toEqual(['price', 'day', 'name', 'kind']);
		expect(placeColumn(REST, 'shop', 0)).toEqual(REST);
	});

	it('steps one place, and says when there is none left', () => {
		expect(stepColumn(REST, 'kind', -1)).toEqual(['day', 'kind', 'name', 'price']);
		expect(stepColumn(REST, 'kind', 1)).toEqual(['day', 'name', 'price', 'kind']);
		expect(stepColumn(REST, 'day', -1)).toBeNull();
		expect(stepColumn(REST, 'price', 1)).toBeNull();
	});

	it('knows the table at rest', () => {
		expect(atRest(REST, RULES)).toBe(true);
		expect(atRest(['name', 'day', 'kind', 'price'], RULES)).toBe(false);
	});
});

// The list shipped before the choice: a member who touches nothing sees no change.
it('leaves Transactions as it was', () => {
	expect(restingColumns(TRANSACTION_COLUMNS)).toEqual([
		'date',
		'label',
		'category',
		'tags',
		'amount'
	]);
});
