import type { Denomination } from './money';
import { MAX_BULK_TAG_TRANSACTIONS } from './tags';

/** How many transactions one action changes at most (#1879), the bulk tag's own figure. */
export const MAX_SELECTED = MAX_BULK_TAG_TRANSACTIONS;

/** A ticked row: what its line shows, so the sum of the ticked rows is the sum of what is read. */
export interface SelectedRow extends Denomination {
	id: string;
	amountCents: number;
}

/** What the ticked rows add up to, one sum per currency: two currencies are never added. */
export function sumSelected(rows: Iterable<SelectedRow>): Array<Omit<SelectedRow, 'id'>> {
	const sums = new Map<string, Omit<SelectedRow, 'id'>>();
	for (const { amountCents, currency, exponent } of rows) {
		const key = `${currency}:${exponent}`;
		const sum = sums.get(key);
		if (sum) sum.amountCents += amountCents;
		else sums.set(key, { amountCents, currency, exponent });
	}
	return [...sums.values()];
}
