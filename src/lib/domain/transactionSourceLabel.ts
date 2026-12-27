import * as m from '$lib/paraglide/messages';
import type { TransactionSource } from './transaction';

/**
 * What a transaction's stored `source` is called on screen, as `importProfileLabel` does for an
 * import. Every file format stores `csv`, so its label names a file and not a format. An unknown
 * token (a restored backup can hold any) shows as it is, which is how it gets found.
 */
export function transactionSourceLabel(source: string): string {
	switch (source as TransactionSource) {
		case 'manual':
			return m.transactions_source_manual();
		case 'adjustment':
			return m.statement_adjustment_label();
		case 'csv':
			return m.transactions_source_file();
		case 'revolut':
			return m.imports_profile_revolut();
		case 'banque_populaire':
			return m.imports_profile_banque_populaire();
		case 'enablebanking':
			return m.transactions_source_bank();
		default:
			return source;
	}
}
