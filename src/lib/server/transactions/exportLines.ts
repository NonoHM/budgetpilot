import { applyKindSign, type TransactionNature } from '$lib/domain/transaction';
import type { CategoryAllocation } from '$lib/domain/allocation';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { mapTransactionAllocations, type TransactionRowForMapping } from './nature';
import { resolveTransactionType } from './totals';

/** One line of an export: one category a transaction's money went to. */
export interface ExportLine {
	allocation: CategoryAllocation;
	/** The line's amount, with the sign of the file. */
	amountCents: number;
	/** Its place among ALL the lines of the transaction, and how many those are. */
	index: number;
	count: number;
}

/**
 * The lines a transaction gives a file, the same in every format that has lines.
 *
 * Stored amounts carry no reliable sign (`type` wins over it, and imports store magnitudes), so the
 * sign is derived from the resolved type, on the parts too: that keeps Σ parts = total in the file.
 * Through `applyKindSign`, which the transactions list calls too: written out here, it once let the
 * list and the file disagree.
 *
 * `index` and `count` describe the FULL group even when the category filter keeps some lines of it:
 * a group cut by a filter then reads as incomplete, rather than as a smaller, complete one.
 *
 * @param categoryKey the active `?category=` filter through `computeNameKey`, or null.
 */
export function exportLinesOf(
	transaction: TransactionRowForMapping,
	mappingMap: Map<string, TransactionNature>,
	categoryKey: string | null
): ExportLine[] {
	const type = resolveTransactionType(transaction);
	const lines = mapTransactionAllocations(transaction, mappingMap).map(
		(allocation, index, { length }) => ({
			allocation,
			amountCents: applyKindSign(allocation.amountCents, type),
			index,
			count: length
		})
	);
	return categoryKey
		? lines.filter(({ allocation }) => computeNameKey(allocation.category) === categoryKey)
		: lines;
}
