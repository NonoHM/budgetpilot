import type { ColumnRules } from './tableColumns';

/** The columns of the transactions list (#1879). */
export type TransactionColumn =
	'date' | 'label' | 'category' | 'tags' | 'account' | 'nature' | 'note' | 'amount';

export const TRANSACTION_COLUMNS: ColumnRules<TransactionColumn> = {
	cookie: 'bp-columns-transactions',
	all: ['date', 'label', 'category', 'tags', 'account', 'nature', 'note', 'amount'],
	fixed: ['label', 'amount'],
	extra: ['account', 'nature', 'note']
};
