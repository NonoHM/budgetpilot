import type { TableSort, TableSortRules } from './tableSort';

/**
 * The orders of the transactions list (#1879). Not the label: the list shows a name worked out from
 * the bank's text, and a sort on the text would look wrong. The first press on the amount puts the
 * largest expense on top.
 */
export const TRANSACTION_SORT: TableSortRules<'date' | 'amount'> = {
	first: { date: 'desc', amount: 'asc' },
	rest: { key: 'date', dir: 'desc' }
};
export type TransactionSort = TableSort<'date' | 'amount'>;
