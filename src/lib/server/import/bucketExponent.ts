import { rescaleMinorUnits } from '$lib/domain/money';
import type { ImportedTransaction } from './types';

/**
 * Every row and split part at the bucket's `exponent`, or null when one is not exactly
 * representable there (#1500). The ONE conversion: persist writes what this returns, and the
 * collision check keys and totals the same rows, so the two cannot disagree about a stored figure.
 */
export function toBucketExponent(
	rows: readonly ImportedTransaction[],
	exponent: number
): ImportedTransaction[] | null {
	const converted: ImportedTransaction[] = [];
	for (const row of rows) {
		const amountCents = rescaleMinorUnits(row.amountCents, row.exponent, exponent);
		if (amountCents === null) return null;
		let splitParts: ImportedTransaction['splitParts'];
		if (row.splitParts) {
			splitParts = [];
			for (const part of row.splitParts) {
				const partCents = rescaleMinorUnits(part.amountCents, row.exponent, exponent);
				if (partCents === null) return null;
				splitParts.push({ ...part, amountCents: partCents });
			}
		}
		converted.push({ ...row, amountCents, exponent, ...(splitParts ? { splitParts } : {}) });
	}
	return converted;
}
