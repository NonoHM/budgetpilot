import type { ImportedTransaction } from '$lib/server/import/types';

/**
 * A parse's debit and credit totals, for specs that use them as a sign oracle (#1587).
 *
 * The parse no longer carries totals: before the account is chosen, a file can mix currencies and
 * no single sum means anything. The screen's totals come from the write, in the account's one
 * denomination. This sums the parsed rows the way the write does, and throws on a mixed file, so a
 * spec cannot assert a cross-currency figure either.
 */
export function parsedTotals(transactions: readonly ImportedTransaction[]): {
	debit: number;
	credit: number;
} {
	const currencies = new Set(transactions.map((row) => row.declaredCurrency));
	if (currencies.size > 1) throw new Error(`parsedTotals over ${[...currencies].join(', ')}`);
	let debit = 0;
	let credit = 0;
	for (const row of transactions) {
		if (row.metadata.type === 'expense') debit += Math.abs(row.amountCents);
		if (row.metadata.type === 'income') credit += Math.abs(row.amountCents);
	}
	return { debit, credit };
}
