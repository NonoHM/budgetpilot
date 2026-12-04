/** A currency some fetched rows declared, and how many, that the sync did not write. */
export interface OtherCurrencyRows {
	currency: string;
	rows: number;
}

/**
 * THE ONE DECISION on the currency of bank-synced rows (#695), before the import batch.
 *
 * A row is written only in its bucket's currency. A row declaring another one is counted in
 * `otherCurrency`, never re-denominated (#600) and never written: the same rule as a file into an
 * account (C5, « the chosen account keeps its rows, the others are listed »). A bucket's currency
 * is decided once, at authorization, never moved here: an empty bucket is not an undecided one.
 *
 * A row that declares nothing takes the bucket's currency (the file-evidence rule).
 */
export function sortSyncedRowsByCurrency<Row extends { declaredCurrency?: string }>(
	rows: readonly Row[],
	currency: string
): { kept: Row[]; otherCurrency: OtherCurrencyRows[] } {
	const kept: Row[] = [];
	const counts = new Map<string, number>();
	for (const row of rows) {
		const code = row.declaredCurrency;
		if (!code || code === currency) kept.push(row);
		else counts.set(code, (counts.get(code) ?? 0) + 1);
	}
	return { kept, otherCurrency: [...counts].map(([code, n]) => ({ currency: code, rows: n })) };
}
