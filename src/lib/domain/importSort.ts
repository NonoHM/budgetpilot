import type { TableSort, TableSortRules } from './tableSort';

/** The orders of the imports history (#1879): when, or the name shown for the file. */
export const IMPORT_SORT: TableSortRules<'date' | 'file'> = {
	first: { date: 'desc', file: 'asc' },
	rest: { key: 'date', dir: 'desc' }
};
export type ImportSort = TableSort<'date' | 'file'>;
