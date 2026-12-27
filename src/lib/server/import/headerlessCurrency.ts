import { importColumnCells } from './columnDateState';
import { currencyOfCell, isCurrencyCodeCell, isCurrencyColumnName } from './currencyDeclaration';
import { foldExactHeader } from './utils/encoding';
import type { ColumnMappingInput } from './mapping/model';
import type { CsvImportSummary, ParsedCsvRow, UndeclaredCurrencyColumn } from './types';
import { firstTransactionIndex } from './utils/csv';

/**
 * #1213: WHICH COLUMNS OF A HEADERLESS FILE READ AS A CURRENCY, by index, in file order.
 *
 * Owner ruling of 2026-11-04: a column whose every non-empty value is an ISO 4217 code EXHIBITS a
 * currency, so the screen asks rather than filing the rows under the account's currency. The file
 * then shows the ambiguity without proving the answer (AGENTS.md, « a property that changes how
 * values are read »: ask). At least one non-empty value, so a blank column exhibits nothing.
 *
 * The one detector: `columnProposals` prefills the Currency role from it and both doors ask from it
 * (`currencyColumnsToAsk`), so the screen and the door cannot disagree about which column is a currency.
 *
 * #1262: with a header row, line 1 is the header and is skipped, so `Ccy` above a column of USD does
 * not hide it. A header the import reads by name (`currency`, `devise`) declares on its own, on
 * every later file too, so it is no question and is left out.
 *
 * #1601: only the lines from the first transaction on are read (`firstTransactionIndex`), under either
 * answer about line 1: a title or header line above them neither hides the column nor makes one.
 */
export function currencyCodeColumns(rows: ParsedCsvRow[], hasHeaderRow: boolean): number[] {
	const header = hasHeaderRow ? (rows[0]?.cells ?? []) : [];
	// Line 1 stays, read as headers: `importColumnCells` takes the columns from its width.
	const data = [...rows.slice(0, 1), ...rows.slice(firstTransactionIndex(rows, hasHeaderRow))];
	return importColumnCells(data, true).flatMap((cells, index) => {
		if (isCurrencyColumnName(foldExactHeader(header[index] ?? ''))) return [];
		return readsAsCodes(cells) ? [index] : [];
	});
}

function readsAsCodes(cells: string[]): boolean {
	// Blank as the declaration reads blank (`currencyOfCell`), invisible characters included: a
	// zero-width space counted as filled hid the column, and its rows were stored in the account's
	// currency (#1213 code pass A, finding 2).
	const filled = cells.filter((cell) => currencyOfCell(cell) !== null);
	return filled.length > 0 && filled.every(isCurrencyCodeCell);
}

/**
 * #1601: the columns of currency codes this parse did not read, each with the codes it holds on rows
 * that declare no currency (`declares`). Rows that declare are read by their declaration (#1591
 * ruling), so an extra `Original Currency` beside them is no question; a row whose `currency` is
 * blank declares nothing and still is one. `held`: the columns the parse reads as something else.
 */
export function undeclaredCurrencyColumns(
	rows: ParsedCsvRow[],
	hasHeaderRow: boolean,
	held: readonly number[],
	declares: (cells: string[]) => boolean
): UndeclaredCurrencyColumn[] {
	const undeclared = rows
		.slice(firstTransactionIndex(rows, hasHeaderRow))
		.filter((row) => !declares(row.cells));
	return currencyCodeColumns(rows, hasHeaderRow)
		.filter((index) => !held.includes(index))
		.map((index) => {
			const cells = undeclared.map((row) => row.cells[index] ?? '').filter(isCurrencyCodeCell);
			return { index, codes: [...new Set(cells.map((cell) => currencyOfCell(cell) as string))] };
		});
}

/**
 * THE ONE RULE both doors ask from (#1591, #1601), once the destination is known: a column holding a
 * code other than the destination's currency. One that only repeats it is asked by neither: its
 * answer could not change a stored row.
 */
export function currencyColumnsToAsk(
	summary: Pick<CsvImportSummary, 'undeclaredCurrencyColumns'>,
	destinationCurrency: string
): number[] {
	return (summary.undeclaredCurrencyColumns ?? [])
		.filter(({ codes }) => codes.some((code) => code !== destinationCurrency))
		.map(({ index }) => index);
}

/**
 * The member's answer to « which column is the currency », as posted (`currencyIndex`).
 *
 * - `designated`: a decimal index of this file, held by no other role. That column is the file's
 *   declaration, read exactly as a `currency` header is.
 * - `declined`: the literal `none`, posted only by « No currency column ». The account's currency
 *   applies, because the member said so.
 * - `absent`: nothing posted, or an empty field. Nobody answered, so a detected column is asked.
 * - `invalid`: anything else. Refused, never coerced (ASVS v5.0.0-2.2.1).
 */
export type CurrencyAnswer =
	| { kind: 'designated'; index: number }
	| { kind: 'declined' }
	| { kind: 'absent' }
	| { kind: 'invalid' };

export function readCurrencyAnswer(
	raw: FormDataEntryValue | null,
	mapping: Pick<
		ColumnMappingInput,
		'dateIndex' | 'labelIndex' | 'amountIndex' | 'categoryIndex' | 'columnCount'
	>
): CurrencyAnswer {
	if (raw === null || raw === '') return { kind: 'absent' };
	if (raw === 'none') return { kind: 'declined' };
	// Same grammar as `parseIndex` in `designation.ts`: decimal digits only, so `3abc`, `-1`, `0x3`
	// and ` 3` are refused rather than read.
	if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return { kind: 'invalid' };
	const index = Number(raw);
	if (!Number.isSafeInteger(index) || index >= mapping.columnCount) return { kind: 'invalid' };
	const held = [mapping.dateIndex, mapping.labelIndex, mapping.amountIndex, mapping.categoryIndex];
	return held.includes(index) ? { kind: 'invalid' } : { kind: 'designated', index };
}
