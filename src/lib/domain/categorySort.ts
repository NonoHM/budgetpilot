import type { TableSort, TableSortRules } from './tableSort';

/** The orders of the categories (#1879): their name, or how many transactions they hold. */
export const CATEGORY_SORT: TableSortRules<'name' | 'count'> = {
	first: { name: 'asc', count: 'desc' },
	rest: { key: 'name', dir: 'asc' }
};
export type CategorySort = TableSort<'name' | 'count'>;
