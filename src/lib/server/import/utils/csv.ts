import { isStorableIsoDate, isTooFarAhead, isValidIsoDate } from '$lib/domain/transaction';
import { parseAmountShape } from './money';
import { refusalCellValue } from './safety';
import type {
	CsvImportResult,
	CsvImportSummary,
	ParsedCsvRow,
	ResolvedCsvImportProfile
} from '../types';
import type { CsvRefusal, CsvRefusalFact, CsvRefusalScope } from '../refusals';
import { normalizeHeaderName, normalizeMojibakeText } from './encoding';
import { AMBIGUOUS_DATE_PATTERN, DEFAULT_DATE_ORDER, type DateOrder } from '../dateOrder';

export function parseRows(content: string): ParsedCsvRow[] {
	const separator = detectSeparator(content);
	const rows: ParsedCsvRow[] = [];
	let field = '';
	let row: string[] = [];
	let inQuotes = false;
	let line = 1;
	let rowStartLine = 1;

	for (let index = 0; index < content.length; index += 1) {
		const char = content[index];
		const next = content[index + 1];

		if (char === '"' && inQuotes && next === '"') {
			field += '"';
			index += 1;
			continue;
		}

		if (char === '"') {
			inQuotes = !inQuotes;
			continue;
		}

		if (char === separator && !inQuotes) {
			row.push(field);
			field = '';
			continue;
		}

		if ((char === '\n' || char === '\r') && !inQuotes) {
			if (char === '\r' && next === '\n') index += 1;
			row.push(field);
			if (row.some((cell) => cell.trim() !== '')) rows.push({ cells: row, line: rowStartLine });
			field = '';
			row = [];
			line += 1;
			rowStartLine = line;
			continue;
		}

		if (char === '\n' || char === '\r') {
			line += 1;
		}
		field += char;
	}

	row.push(field);
	if (row.some((cell) => cell.trim() !== '')) rows.push({ cells: row, line: rowStartLine });
	return rows;
}

/**
 * The index of the file's first DATA row, given the answer about line 1. THE ONE DEFINITION.
 *
 * `false` is the only answer that makes line 1 data: an absent answer means a header row, which is
 * what detection assumes and what every caller that predates the « Première ligne » switch meant.
 * Every reader of the rows asks here rather than restating the comparison, because the parse, the
 * date verdict and the designation screen's facts must agree about which line is the first
 * transaction, and #735 was the screen skipping a line the parse read.
 */
export function firstDataRowIndex(hasHeaderRow: boolean | undefined): 0 | 1 {
	return hasHeaderRow === false ? 0 : 1;
}

/**
 * The first line that can be a transaction: the first carrying both a date and an amount (#1601).
 * THE ONE DEFINITION of where the data starts for a fact read off a column. Every line before it is
 * above the data (a title, the headers), whatever its cells hold and whichever answer line 1 got.
 * Without such a line nothing is importable, and the answer about line 1 stands alone.
 */
export function firstTransactionIndex(
	rows: readonly ParsedCsvRow[],
	hasHeaderRow: boolean | undefined
): number {
	const start = firstDataRowIndex(hasHeaderRow);
	const first = rows.findIndex(
		({ cells }, index) =>
			index >= start &&
			cells.some(isDateCellUnderEitherReading) &&
			cells.some((cell) => parseAmountShape(cell) !== null)
	);
	return first === -1 ? start : first;
}

export function normalizeParsedRows(rows: ParsedCsvRow[]): ParsedCsvRow[] {
	return rows.map((row, rowIndex) => ({
		line: row.line,
		cells: row.cells.map((cell) => normalizeImportCell(cell, rowIndex === 0))
	}));
}

/**
 * What a bank may write AFTER the date in the same cell, and nothing else. #366.
 *
 * Both date patterns below match a PREFIX deliberately: Revolut writes `2026-08-01 10:00:00` in
 * its date column and anchoring at `$` would refuse it. The prefix match is therefore kept and
 * paired with this rule, which decides whether the part that was NOT matched is admissible.
 *
 * Only a time is. A second date is not, and neither is arbitrary text: both mean the cell is not
 * a date column, and the user pointed the date role at the wrong column — which is a thing to
 * SAY rather than to guess past.
 *
 * Deliberately narrow, and it fails in the safe direction. A form no fixture carries (`10:00 CET`)
 * is refused, and a refusal is a thing the user can read and act on; the defect it replaces was a
 * wrong date they could not see. Widen it when a real statement demands it — never pre-emptively,
 * because every widening here is a widening of what imports SILENTLY.
 */
const TIME_AFTER_DATE =
	/^[ T]\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?\s*(?:Z|[+-]\d{2}:?\d{2}|[AP]\.?M\.?)?$/i;

/**
 * The empty-remainder branch is live only on the French `dd/mm/yyyy` path: on the ISO path,
 * `isValidIsoDate(trimmed)` already returns for a bare ISO date before this function is ever
 * called, so `remainder === ''` never reaches here through that path.
 */
function isTimeOnlyRemainder(remainder: string): boolean {
	return remainder === '' || TIME_AFTER_DATE.test(remainder);
}

/**
 * A date cell to an ISO `yyyy-mm-dd`, or the value UNCHANGED when it is not one.
 *
 * Returning the input unchanged is the refusal mechanism: every caller passes the result to
 * `isValidIsoDate`, which produces the ordinary `invalid-date` fact naming the column and the
 * value. Refusing inside this function would need a new refusal code (#290) for a case the
 * existing one already describes accurately.
 *
 * An IMPOSSIBLE date is still normalised — `31/02/2026` becomes `2026-02-31` — so that the same
 * downstream check refuses it. Only an UNACCOUNTED-FOR remainder is returned as-is.
 *
 * **So a non-empty result is not evidence of validity, and an ISO-shaped one is not either**:
 * `CARD_PAYMENT` comes back unchanged and `31/13/2026` comes back as `2026-13-31`, and the only
 * validity test is `isValidIsoDate` on the result, as `readDateCell` below pairs them (#632).
 */
export function normalizeDate(value: string, dateOrder: DateOrder = DEFAULT_DATE_ORDER): string {
	const trimmed = value.trim();
	if (isValidIsoDate(trimmed)) return trimmed;

	const isoDateTime = /^(\d{4}-\d{2}-\d{2})([\s\S]*)$/.exec(trimmed);
	if (isoDateTime && isValidIsoDate(isoDateTime[1])) {
		return isTimeOnlyRemainder(isoDateTime[2]) ? isoDateTime[1] : trimmed;
	}

	// The grammar lives in `dateOrder.ts` and is SHARED with the detector that reads a column's
	// order, rather than restated here. The two must agree on what an ambiguous date is: a cell
	// the detector does not recognise and this function reads as a date is a cell whose order was
	// never considered. The separator set, including why `.` is in it, is documented there.
	const frenchDate = AMBIGUOUS_DATE_PATTERN.exec(trimmed);
	if (!frenchDate) return trimmed;

	// The ONLY place the two readings differ. Both components are still validated downstream by
	// `isValidIsoDate`, so a month-first reading of `13/01/2026` is normalised to `2026-13-01`
	// and refused there, exactly as an impossible day-first date already is: this function does
	// not acquire a second way to refuse.
	const [, first, second, year, remainder] = frenchDate;
	const [day, month] = dateOrder === 'month-first' ? [second, first] : [first, second];
	if (!isTimeOnlyRemainder(remainder)) return trimmed;
	return `${year}-${month}-${day}`;
}

/**
 * THE ONE DEFINITION OF « IS THIS CELL A DATE »: the ISO value, or `null`.
 *
 * ## Why this exists rather than each caller composing the pair itself
 *
 * The row loop and the designation screen both have to answer this question about the same
 * column, and they must answer it identically. If they compose it separately they will drift, and
 * the failure is not a crash: the screen states that a column holds dates and the import then
 * refuses every row of it, or the reverse. A screen that describes an import the import will not
 * perform is the standing bar, not a tidiness question, so the pairing is centralised and
 * `columnDateState.spec.ts` asserts structurally that no other production module composes it.
 *
 * ## THE SHORTCUT THIS REPLACES, NAMED SO IT IS NOT REDISCOVERED
 *
 * `normalizeDate` is a PASS-THROUGH for anything it does not recognise, so
 * `normalizeDate(cell) !== ''` is true of every non-empty cell in the file and would report a
 * column of `CARD_PAYMENT` as a column of dates. Measured 2026-09-16: `CARD_PAYMENT` returns
 * `CARD_PAYMENT`, and `31/13/2026` returns the ISO-SHAPED `2026-13-31`, which names month 13.
 * The result of `normalizeDate` is a REORDERING and is not known to be a date; only this pairing
 * decides that. See #632.
 *
 * Pure: no clock, no locale, no ambient state, so a state derived from it can be recomputed from
 * the same cells. See `AGENTS.md` under « Code style ».
 */
export function readDateCell(value: string, dateOrder?: DateOrder): string | null {
	const normalized = normalizeDate(value, dateOrder);
	return isValidIsoDate(normalized) ? normalized : null;
}

/**
 * Whether this cell is a date under EITHER reading, which is the reading-independent question.
 *
 * Plate 7m's two states, `no-dates` and `empty`, are stated on the designation row BEFORE the
 * order question is answered, so they may not depend on its answer. A cell that parses one way
 * and not the other is still a date cell whose order is in dispute, and calling it « not a date »
 * would prejudge exactly the question the screen is about to ask.
 */
export function isDateCellUnderEitherReading(value: string): boolean {
	return readDateCell(value, 'day-first') !== null || readDateCell(value, 'month-first') !== null;
}

/**
 * THE FALL-THROUGH: the first candidate that reads as a calendar date, with its index so
 * `readRowDate` can name the cell it came from, or `null` when none does.
 *
 * **`normalizeDate`'s narrowing does not survive this loop, and this is the shape that shows it.**
 * `normalizeDate` alone only ever moves a value from normalised to refused, so nothing that
 * imported correctly can import DIFFERENTLY. Here it can: growing the unreadable set grows the
 * fall-through set, so a row whose first column stops being readable lands on a LATER column's
 * date rather than on a wrong one. That is a value change, not a refusal, and it is silent.
 *
 * `banque-populaire.ts` is the case to reason about, because it passes THREE candidates:
 * `Date operation`, then `Date de comptabilisation`, then `Date de valeur`, and on a real
 * statement those are three genuinely different dates. A two-candidate fixture whose second
 * column is obviously the right answer cannot distinguish "fell through correctly" from
 * "fell through at all"; that fixture was chosen once for legibility and it is why the
 * property above was first recorded as strictly safe, which it is not. `dateFallThrough.spec.ts`
 * pins the fall-through against a control where the first column IS readable, and the two
 * columns carry different dates on purpose.
 *
 * This was `normalizeFirstValidDate`, which returned the date or an unreadable best effort for the
 * caller to test again. #758 needed to know WHICH candidate the date came from, and with
 * `readRowDate` as its only reader the best effort had no consumer left, so it went.
 */
function firstReadableDate(
	values: ReadonlyArray<string | undefined>,
	dateOrder?: DateOrder
): { date: string; index: number } | null {
	for (const [index, value] of values.entries()) {
		const normalized = normalizeDate(value ?? '', dateOrder);
		if (isValidIsoDate(normalized)) return { date: normalized, index };
	}
	return null;
}

/** A row's date, or the fact that refuses the row. */
export type RowDate =
	| { kind: 'date'; date: string }
	| {
			kind: 'refused';
			fact: Extract<
				CsvRefusalFact,
				{ code: 'invalid-date' | 'date-out-of-range' | 'date-too-far-ahead' }
			>;
	  };

/**
 * THE ONE READING OF A ROW'S DATE, on every parse path (#758). Every profile reads its row date
 * here, whether it has one candidate column or three, and `dateYearRange.spec.ts` enumerates the
 * registry to hold them to it.
 *
 * Three refusals, in this order, and the order is the point:
 *
 * 1. No candidate reads as a calendar date: `invalid-date`, naming the FIRST candidate and the
 *    first present value, exactly as each profile did before this function existed.
 * 2. The candidate that DID read carries a year outside `STORABLE_YEARS`: `date-out-of-range`,
 *    naming that candidate's column and cell.
 * 3. That date is further ahead of `now` than a transaction may be (#1565): `date-too-far-ahead`,
 *    naming the same two. Without `now` this one is not judged; `parseCsvTransactionRows`, the door
 *    both import routes use, requires it.
 *
 * ## THE RANGE IS JUDGED AFTER THE FALL-THROUGH, NEVER INSIDE IT
 *
 * Folding the range into « is this a date » would make an out-of-range first column count as
 * unreadable, and the row would import under the NEXT column's date, a different date, without a
 * word: the silent value change `firstReadableDate`'s docstring already warns the fall-through
 * can produce. A year the file wrote is refused where it was written.
 *
 * ## Why this is not `readDateCell`
 *
 * `readDateCell` answers « is this cell a date », which the designation screen asks about a whole
 * column (`columnDateState.ts`). A year 0000 cell IS a date, so the screen correctly calls its
 * column a date column, and the row is refused here with the reason. Putting the range there would
 * make the screen call a date column « no dates ».
 *
 * Pure: `now` is passed in; no locale, no ambient state.
 */
export function readRowDate(
	candidates: ReadonlyArray<{ column: string; value: string | undefined }>,
	dateOrder?: DateOrder,
	now?: Date
): RowDate {
	const values = candidates.map((candidate) => candidate.value);
	const read = firstReadableDate(values, dateOrder);
	if (!read) {
		return {
			kind: 'refused',
			fact: {
				code: 'invalid-date',
				// #623: a HEADER CELL, not a literal role name, on the `mapped` profile (the user's
				// own file's header, through `columns.date`). `value` beside it was already bounded;
				// this closes the asymmetry so both halves of the fact obey the same rule before
				// either reaches the page's data.
				column: refusalCellValue(candidates[0]?.column ?? ''),
				value: refusalCellValue(firstPresentValue(...values))
			}
		};
	}
	const code = !isStorableIsoDate(read.date)
		? 'date-out-of-range'
		: now && isTooFarAhead(read.date, 'transaction', now)
			? 'date-too-far-ahead'
			: null;
	if (code) {
		const source = candidates[read.index];
		return {
			kind: 'refused',
			fact: {
				code,
				column: refusalCellValue(source.column),
				value: refusalCellValue(source.value ?? '')
			}
		};
	}
	return { kind: 'date', date: read.date };
}

export function emptyResult(
	facts: CsvRefusalFact[],
	profile: ResolvedCsvImportProfile = 'generic',
	totalRows = 0
): CsvImportResult {
	return {
		transactions: [],
		// header-not-recognized has nowhere to point but the header row, never the file as a
		// whole: the catalogue calls this out as the one exception to the { kind: 'file' } default.
		invalidRows: facts.map((fact) => ({
			scope: fact.code === 'header-not-recognized' ? { kind: 'header' } : { kind: 'file' },
			fact
		})),
		summary: buildSummary({
			profile,
			totalRows,
			validRows: 0,
			// Not `facts.length`. Every fact reaching here is scoped to the file or to the header, so
			// none of them is a row, and counting them as rows is what made a refused import report
			// « 8 lignes lues, 3 invalides » with five rows unaccounted for.
			invalidRows: 0,
			fileLevelRefusals: facts.length,
			duplicateRows: 0,
			dates: []
		})
	};
}

export function addRefusal(
	refusals: CsvRefusal[],
	scope: CsvRefusalScope,
	fact: CsvRefusalFact,
	field?: string
): void {
	refusals.push({ scope, fact, field });
}

export function isIgnorableBankingRow(row: string[]): boolean {
	const joined = row.join(' ').trim().toLowerCase();
	if (!joined) return true;
	return /^(solde|total|sous-total|note|informations?|export|page)\b/.test(joined);
}

export function buildSummary(input: {
	profile: ResolvedCsvImportProfile;
	totalRows: number;
	validRows: number;
	invalidRows: number;
	fileLevelRefusals: number;
	duplicateRows: number;
	dates: string[];
}): CsvImportSummary {
	const sortedDates = [...input.dates].sort();
	return {
		profile: input.profile,
		totalRows: input.totalRows,
		validRows: input.validRows,
		invalidRows: input.invalidRows,
		fileLevelRefusals: input.fileLevelRefusals,
		duplicateRows: input.duplicateRows,
		period: {
			from: sortedDates[0] ?? null,
			to: sortedDates.at(-1) ?? null
		}
	};
}

/**
 * Every spelling the FILE uses for one folded header name, distinct, in file order.
 *
 * The fold is what creates a duplicate, so the folded name is exactly the wrong thing to put in
 * the refusal: a file carrying `Libellé` and `libelle` is refused because two headers the user can
 * see are different are the same to us, and « Colonne dupliquée : libelle » sends them looking for
 * a string their file does not contain. `mapped.ts` learned this on `amount-split-across-columns`,
 * where quoting the folded form sent a user hunting for « zone 10 » in a file reading `Zone 10`.
 *
 * Distinct rather than one per column, because the ordinary case is two columns spelled the same
 * way and « Libellé, Libellé » says nothing the singular does not.
 */
export function duplicatedHeaderSpellings(
	rawCells: string[],
	folded: string[],
	foldedName: string
): string[] {
	const seen = new Set<string>();
	const spellings: string[] = [];
	folded.forEach((name, index) => {
		if (name !== foldedName) return;
		const original = (rawCells[index] ?? '').trim();
		if (seen.has(original)) return;
		seen.add(original);
		spellings.push(original);
	});
	return spellings;
}

export function getDuplicateHeaders(headers: string[]): string[] {
	const seen = new Set<string>();
	const duplicates = new Set<string>();
	for (const header of headers) {
		if (seen.has(header)) duplicates.add(header);
		seen.add(header);
	}
	return [...duplicates];
}

export function toRecord(headers: string[], row: string[]): Record<string, string> {
	// No prototype: a header is the file's text, and `__proto__` read off a plain object is
	// `Object.prototype`, not its cell (#1262 security review).
	const record: Record<string, string> = Object.create(null);
	headers.forEach((header, index) => {
		record[header] = row[index] ?? '';
	});
	return record;
}

export function normalizeHeaderCells(headers: string[]): string[] {
	const normalized = headers.map((header) => normalizeHeaderName(header));
	while (normalized[normalized.length - 1] === '') normalized.pop();
	return normalized;
}

function detectSeparator(content: string): string {
	const firstLine = content.split(/\r?\n/, 1)[0] ?? '';
	const candidates = [',', ';', '\t'];
	return candidates.reduce((best, candidate) =>
		countOccurrences(firstLine, candidate) > countOccurrences(firstLine, best) ? candidate : best
	);
}

function countOccurrences(value: string, needle: string): number {
	return value.split(needle).length - 1;
}

function firstPresentValue(...values: Array<string | undefined>): string {
	return values.find((value) => value?.trim())?.trim() ?? '';
}

function normalizeImportCell(value: string, isHeader: boolean): string {
	const withoutBom = value.replace(/^\uFEFF/, '');
	if (!isHeader && looksLikeAmount(withoutBom)) return withoutBom;
	return normalizeMojibakeText(withoutBom);
}

function looksLikeAmount(value: string): boolean {
	const trimmed = value.trim();
	return /^[+-]?\s*\d[\d\s.,]*$/.test(trimmed);
}
