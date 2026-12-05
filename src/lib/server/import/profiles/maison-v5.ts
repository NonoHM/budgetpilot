import type { CsvImportResult, CsvProfileParseInput, ParsedCsvRow } from '../types';
import { foldExactHeader } from '../utils/encoding';
import { normalizeParsedRows } from '../utils/csv';
import {
	MAISON_V4_HEADER,
	maisonV4DateColumns,
	parseMaisonV4Rows,
	readMaisonAccount as readMaisonV4Account
} from './maison-v4';

/**
 * Version 5 of the export format: version 4 plus the row's OWN nature (#1603).
 *
 * `nature` stays the EFFECTIVE nature, the one the app's reports read (OD-4: per part, from each
 * part's category), because the file is also a view a member opens in a spreadsheet. It cannot say
 * whether that nature was the row's own (`natureManual`, shown « (manual) ») or only its category's
 * mapping, and since #1580 the two count differently: a row's own Transfer leaves income and
 * expenses, a mapped one does not. Earlier versions read `nature` back as the row's own, so every
 * mapped nature came back pinned on the row and a round trip moved figures.
 *
 * `nature_ligne` carries the row's own nature, blank when it has none, the same on every line of a
 * répartition. On import it REPLACES `nature` before the version 4 parser runs, so the nature that
 * comes back pinned is exactly the one that left pinned, and a mapped one comes back unpinned and
 * resolves through the destination's own mappings again. An edit to `nature` alone is therefore
 * not read back: the user docs say to edit `nature_ligne`.
 *
 * Same versioning rule as before: exact ordered equality, appended, earlier versions untouched. A
 * version 2 to 4 file already on disk still reads its `nature` as the row's own: it cannot tell.
 */
export const MAISON_V5_HEADER = `${MAISON_V4_HEADER};nature_ligne`;

const MAISON_V5_HEADERS = MAISON_V5_HEADER.split(';');
const NATURE_COLUMN_INDEX = MAISON_V5_HEADERS.indexOf('nature');

export const maisonV5DateColumns = maisonV4DateColumns;

export function matchesMaisonV5Header(headers: string[]): boolean {
	const normalizedHeaders = headers.map(foldExactHeader);
	return (
		normalizedHeaders.length === MAISON_V5_HEADERS.length &&
		normalizedHeaders.every((header, index) => header === MAISON_V5_HEADERS[index])
	);
}

/** The version 4 parser, fed each line with its own nature in the `nature` cell. */
export function parseMaisonV5Rows(input: CsvProfileParseInput): CsvImportResult {
	return parseMaisonV4Rows({ ...input, rows: toVersion4(input.rows) });
}

/** The account a version 3, 4 or 5 file names, or `null`: see `readMaisonV3Account`. */
export function readMaisonAccount(rows: ParsedCsvRow[]): string | null {
	// Only the header is normalized here: the readers below normalize the cells they read, and
	// normalizing twice is not neutral on doubly mis-encoded text.
	const [header] = normalizeParsedRows(rows.slice(0, 1));
	const isVersion5 = header !== undefined && matchesMaisonV5Header(header.cells);
	return readMaisonV4Account(isVersion5 ? toVersion4(rows) : rows);
}

/**
 * Drops the trailing `nature_ligne` cell from EVERY row, a malformed one included, for the reason
 * version 3 drops `compte`: a hand-edited line one cell short must stay refused by width. A data
 * line of the full width first moves that cell into `nature`; the header row (index 0) only loses
 * it, so the version 4 header check still holds.
 */
function toVersion4(rows: ParsedCsvRow[]): ParsedCsvRow[] {
	return rows.map((row, index) => {
		const cells = row.cells.slice(0, -1);
		if (index > 0 && row.cells.length === MAISON_V5_HEADERS.length) {
			cells[NATURE_COLUMN_INDEX] = row.cells[row.cells.length - 1];
		}
		return { line: row.line, cells };
	});
}
