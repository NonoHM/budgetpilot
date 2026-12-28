import { prisma } from '$lib/server/db';
import { rescaleMinorUnits, type Denomination } from '$lib/domain/money';
import { resolveTransactionType } from '$lib/server/transactions/totals';
import { foldLabelForSource } from './dedupeRecompute';
import type { ImportedTransaction, UnkeyedSource } from './types';
import { sanitizeImportedText } from './utils/safety';

/**
 * The rows left to write once each export line marked as added by hand, or as a statement
 * adjustment, has been paired with a stored transaction of that kind (#1183).
 *
 * Neither kind has a deduplication key, on purpose: a row no file produced must not compete with
 * the rows a file does. So the key cannot recognise one when it comes back through an export, and it
 * was written a second time. The export says which lines these are, so they are compared on their
 * content, against stored rows of the same kind only.
 *
 * - One stored row pairs with one line: two identical expenses with one stored write one.
 * - Whichever account holds the stored row: the manual account is never a statement's destination,
 *   so the file cannot land on it.
 * - Called BEFORE the ordinals are assigned, by the write and by the repeat warning alike, so both
 *   number the same rows.
 *
 * A file with no such line, a bank statement or a sync, is returned as is, with no query.
 */
export async function withoutStoredUnkeyedRows(
	userId: string,
	transactions: ImportedTransaction[],
	bucket: Denomination
): Promise<ImportedTransaction[]> {
	const days = transactions.filter((row) => row.unkeyedSource).map((row) => row.date);
	if (days.length === 0) return transactions;
	days.sort();
	const end = new Date(`${days[days.length - 1]}T00:00:00.000Z`);
	end.setUTCDate(end.getUTCDate() + 1);

	const stored = await prisma.transaction.findMany({
		where: {
			userId,
			source: { in: ['manual', 'adjustment'] satisfies UnkeyedSource[] },
			currency: bucket.currency,
			date: { gte: new Date(`${days[0]}T00:00:00.000Z`), lt: end }
		},
		select: { source: true, date: true, label: true, amountCents: true, exponent: true, type: true }
	});

	const available = new Map<string, number>();
	for (const row of stored) {
		const key = contentKey(
			row.source,
			row.date.toISOString().slice(0, 10),
			// As the import rewrites it: control characters dropped, spaces collapsed.
			sanitizeImportedText(row.label),
			rescaleMinorUnits(Number(row.amountCents), row.exponent, bucket.exponent),
			resolveTransactionType({ ...row, amountCents: Number(row.amountCents) })
		);
		if (key) available.set(key, (available.get(key) ?? 0) + 1);
	}

	return transactions.filter((row) => {
		if (!row.unkeyedSource) return true;
		const amount = rescaleMinorUnits(row.amountCents, row.exponent, bucket.exponent);
		const key = contentKey(row.unkeyedSource, row.date, row.label, amount, row.metadata.type);
		const left = key ? (available.get(key) ?? 0) : 0;
		if (!key || left === 0) return true;
		available.set(key, left - 1);
		return false;
	});
}

/** Null when the amount has no exact value in the destination's unit: nothing to compare. */
function contentKey(
	source: string,
	date: string,
	label: string,
	amount: number | null,
	type: string
): string | null {
	if (amount === null) return null;
	// The export puts an apostrophe before a formula character, inside the label too, and the import
	// keeps it (`exportCsv.ts`, #653). Dropped on both sides, so neither guard hides a match: two
	// labels that differ by an apostrophe alone, on the same day and amount, read as one.
	const words = foldLabelForSource('csv', label.replaceAll("'", ''));
	return JSON.stringify([source, date, words, Math.abs(amount), type]);
}
