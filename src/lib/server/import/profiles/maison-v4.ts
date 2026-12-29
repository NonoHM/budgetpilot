import { DEFAULT_EXPONENT } from '$lib/domain/money';
import type { CsvImportResult, CsvProfileParseInput, ParsedCsvRow } from '../types';
import { foldExactHeader } from '../utils/encoding';
import { normalizeParsedRows } from '../utils/csv';
import { refusalCellValue } from '../utils/safety';
import {
	acceptedDeclarations,
	currencyOfCell,
	importableDenomination
} from '../currencyDeclaration';
import { parseMaisonV2Rows, type LineDenomination } from './maison-v2';
import { MAISON_V3_HEADER, readMaisonV3Account, readNamedAccount } from './maison-v3';
import { MAISON_DATE_COLUMN, withExportedAccount } from './maison';

/**
 * Version 4 of the export format: version 3 plus the currency of each line (#1480).
 *
 * Since #1451 each amount is written at its own exponent, so `1200` on a yen line is 1200 yen and
 * `12.00` on a euro line is twelve euros. Without the code beside it, a file mixing the two cannot
 * be read back: the import read every line at the destination's exponent.
 *
 * `;devise`, lowercase and unaccented like every column before it, and APPENDED: a column a
 * version 3 reader knows keeps its index. `devise` is already one of the names a currency column is
 * recognised under (`CURRENCY_COLUMNS`). Matched by exact ordered equality, like versions 2 and 3:
 * only the set of accepted constants grows, never the comparator. Version 3 is not touched.
 */
export const MAISON_V4_HEADER = `${MAISON_V3_HEADER};devise`;

const MAISON_V4_HEADERS = MAISON_V4_HEADER.split(';');
const ACCOUNT_COLUMN_INDEX = MAISON_V4_HEADERS.indexOf('compte');
const CURRENCY_COLUMN_INDEX = MAISON_V4_HEADERS.indexOf('devise');

/** See `maisonV3DateColumns`: resolved by name, not a constant index. */
export function maisonV4DateColumns(headers: string[]): number[] {
	const index = headers.map(foldExactHeader).indexOf(MAISON_DATE_COLUMN);
	return index >= 0 ? [index] : [];
}

export function matchesMaisonV4Header(headers: string[]): boolean {
	const normalizedHeaders = headers.map(foldExactHeader);
	return (
		normalizedHeaders.length === MAISON_V4_HEADERS.length &&
		normalizedHeaders.every((header, index) => header === MAISON_V4_HEADERS[index])
	);
}

/**
 * The version 2 parser on the first ten columns, each line denominated by its `devise` cell.
 *
 * The currency rules are the ones `resolvedRows.ts` applies to a generic file's `devise` column, so
 * a file is not read two ways by two profiles: a blank cell declares nothing (the destination's
 * exponent applies), a code outside the ISO 4217 table is `unsupported-currency`, and a code other
 * than `onlyCurrency` is `other-currency` (#1454). A known code is read at its own exponent (#1500).
 *
 * Every row drops its last TWO cells, a malformed one included, for the reason version 3 drops one:
 * a row missing a cell must be refused for its width, never read as a shorter version.
 */
export function parseMaisonV4Rows(input: CsvProfileParseInput): CsvImportResult {
	const { onlyCurrency, exponent = DEFAULT_EXPONENT } = input;
	const currencyCells = new Map(
		input.rows.map((row) => [row.line, row.cells[CURRENCY_COLUMN_INDEX] ?? ''])
	);

	const denominate = (line: number): LineDenomination => {
		const cell = currencyCells.get(line) ?? '';
		const code = currencyOfCell(cell);
		if (!code) return { ok: true, exponent };
		const denomination = importableDenomination(code);
		if (!denomination) {
			return {
				ok: false,
				fact: { code: 'unsupported-currency', currency: refusalCellValue(cell) },
				field: 'devise'
			};
		}
		if (onlyCurrency && code !== onlyCurrency) {
			return { ok: false, fact: { code: 'other-currency', currency: code }, field: 'devise' };
		}
		// F1: a bucket created before #1451 at exponent 2 exports a yen line as `1200.00`. Its zero
		// decimals are dropped so the exact value reads at 0; a non-zero excess is still refused.
		return {
			ok: true,
			declaredCurrency: code,
			exponent: denomination.exponent,
			trimFractionZeros: true
		};
	};

	const result = parseMaisonV2Rows(
		{ ...input, rows: input.rows.map(withoutLastTwoColumns) },
		denominate
	);

	// The FILE's declaration, off every row of the right width before any is judged (#600, F2), the
	// fact `/import` asks the account and currency questions with.
	const declaredCurrencies = acceptedDeclarations(
		normalizeParsedRows(input.rows)
			.slice(1)
			.filter((row) => row.cells.length === MAISON_V4_HEADERS.length)
			.map((row) => row.cells[CURRENCY_COLUMN_INDEX] ?? '')
	);
	const declared = { ...result, summary: { ...result.summary, declaredCurrencies } };
	return withExportedAccount(declared, readMaisonAccount(input.rows));
}

function withoutLastTwoColumns(row: ParsedCsvRow): ParsedCsvRow {
	return { line: row.line, cells: row.cells.slice(0, -2) };
}

/**
 * The single account a version 3 or 4 file names, or `null` (see `readMaisonV3Account`). Read from
 * the `compte` column by name: in version 4 the last column is `devise`, and a reader taking the
 * last one would name an account « JPY ».
 */
export function readMaisonAccount(rows: ParsedCsvRow[]): string | null {
	return (
		readNamedAccount(rows, matchesMaisonV4Header, ACCOUNT_COLUMN_INDEX) ?? readMaisonV3Account(rows)
	);
}
