import { importColumnCells } from './columnDateState';
import { currencyOfCell, isCurrencyCodeCell, isCurrencyColumnName } from './currencyDeclaration';
import { foldExactHeader } from './utils/encoding';
import type { ColumnMappingInput } from './mapping/model';
import type { ParsedCsvRow } from './types';

/**
 * #1213: WHICH COLUMNS OF A HEADERLESS FILE READ AS A CURRENCY, by index, in file order.
 *
 * Owner ruling of 2026-11-04: a column whose every non-empty value is an ISO 4217 code EXHIBITS a
 * currency, so the screen asks rather than filing the rows under the account's currency. The file
 * then shows the ambiguity without proving the answer (AGENTS.md, « a property that changes how
 * values are read »: ask). At least one non-empty value, so a blank column exhibits nothing.
 *
 * The one detector: `columnProposals` prefills the Currency role from it and `/import/columns` asks
 * from it, so the screen and the door cannot disagree about which column is a currency.
 *
 * #1262: with a header row, line 1 is the header and is skipped, so `Ccy` above a column of USD does
 * not hide it. A header the import reads by name (`currency`, `devise`) declares on its own, on
 * every later file too, so it is no question and is left out.
 */
export function currencyCodeColumns(rows: ParsedCsvRow[], hasHeaderRow: boolean): number[] {
	return codeColumnsOf(rows, hasHeaderRow, importColumnCells(rows, hasHeaderRow));
}

/** `currencyCodeColumns` over cells already read, so a caller that reads them again pays once. */
function codeColumnsOf(rows: ParsedCsvRow[], hasHeaderRow: boolean, columns: string[][]): number[] {
	const header = hasHeaderRow ? (rows[0]?.cells ?? []) : [];
	return columns.flatMap((cells, index) => {
		if (isCurrencyColumnName(foldExactHeader(header[index] ?? ''))) return [];
		// Blank as the declaration reads blank (`currencyOfCell`), invisible characters included: a
		// zero-width space counted as filled hid the column, and its rows were stored in the account's
		// currency (#1213 code pass A, finding 2).
		const filled = cells.filter((cell) => currencyOfCell(cell) !== null);
		return filled.length > 0 && filled.every(isCurrencyCodeCell) ? [index] : [];
	});
}

/**
 * #1591: the columns of a RECOGNISED file (header row) that `/import` must ask about before writing.
 *
 * The auto path never opens the designation screen, so this is the same detector read at that door:
 * a column of codes no role of the parse holds (`held`), where at least one code is not the
 * destination's currency. A column that only repeats the account's own currency is not asked: its
 * answer could not change a stored row, and the file is never remembered with it (#1262), so the
 * member would answer the same question every month.
 */
export function unreadCurrencyColumns(
	rows: ParsedCsvRow[],
	destinationCurrency: string,
	held: readonly (number | null)[]
): number[] {
	const cells = importColumnCells(rows, true);
	return codeColumnsOf(rows, true, cells).filter(
		(index) =>
			!held.includes(index) &&
			cells[index].some((cell) => {
				const code = currencyOfCell(cell);
				return code !== null && code !== destinationCurrency;
			})
	);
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
