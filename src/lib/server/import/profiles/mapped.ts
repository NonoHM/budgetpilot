import type { CsvImportResult, CsvProfileParseInput, ParsedCsvRow } from '../types';
import type { CsvRefusal } from '../refusals';
import {
	addRefusal,
	buildSummary,
	duplicatedHeaderSpellings,
	firstDataRowIndex,
	getDuplicateHeaders
} from '../utils/csv';
import { refusalCellValue } from '../utils/safety';
import { detectSignIndicatorColumn } from '../signIndicator';
import { detectComplementAmountColumn } from '../splitAmount';
import { applyColumnMapping } from '../mapping/apply';
import {
	MAPPING_ROLES,
	validateColumnMapping,
	type UntrustedColumnMapping,
	type MappingRole
} from '../mapping/model';
import { datedAmountRows, parseResolvedRows } from './resolvedRows';
import { foldExactHeader } from '../utils/encoding';
import { currencyColumnsIn } from '../currencyDeclaration';

export interface MappedParseInput extends CsvProfileParseInput {
	columnMapping: UntrustedColumnMapping | undefined;
	/** False when row 0 is a transaction rather than a title row. Defaults to true. */
	hasHeaderRow?: boolean;
	/** The designated currency column of a headerless file (#1213). Ignored with a header row. */
	currencyIndex?: number;
}

/**
 * Where this file's dates are, as indices, according to the mapping the user made.
 *
 * ## The SEVENTH declaration, and the only one not forced by the compiler
 *
 * `mapped` has no entry in `csvProfileParsers`, for the structural reason this module's own
 * docstring gives, so the required `dateColumns` member cannot reach it and this is a free
 * function called from the door instead. Two mechanisms for one idea, named as two rather than
 * presented as one: the alternative, registering `mapped`, would break « a mapping is never
 * auto-detected », which is a worse trade than an asymmetry that is written down.
 *
 * ## A stored mapping is the POINTER to the evidence, never the evidence
 *
 * Which column holds the date is the user's answer and proves nothing about the bytes just
 * received. How the bytes in that column read is a property of the file, and it is read off the
 * cells here exactly as it is for every other profile. That distinction is why `mapped` is in
 * this family rather than excepted from it, and it is not academic: `posting date` is deliberately
 * absent from the alias table, so a Chase statement reaches the parser ONLY through a designation.
 * The designation screen exists because the bank was not recognised, an unrecognised bank is
 * disproportionately not European, and not European is where month-first lives.
 *
 * Every refusal reason returns an empty list rather than throwing. The file is going to be refused
 * a few lines later by `resolveMappedColumns`, with a sentence naming what the user can do about
 * it, and a date-order complaint arriving first would describe a consequence instead of the cause.
 */
export function mappedDateColumns(
	mapping: UntrustedColumnMapping | undefined,
	headers: string[]
): number[] {
	if (!mapping || !validateColumnMapping(mapping).ok) return [];

	const applied = applyColumnMapping(mapping, headers);
	if (applied.kind !== 'recognised' || applied.columns.date === null) return [];

	// A positional mapping names its column by INDEX, the column the designation screen judged.
	// Looking its line 1 text back up would find the FIRST equal cell when line 1 repeats a value,
	// and refuse a column the screen never asked about (#1200's contradiction pass, F1).
	// `applyByPosition` has already checked the index addresses a column of this file.
	if (mapping.matchBy === 'position' && mapping.dateIndex !== null) return [mapping.dateIndex];

	// Both sides folded, for the reason `resolveMappedColumns` folds: `applyColumnMapping` returns
	// the file's own spelling and the row record is keyed by the folded name.
	const index = headers.map(foldExactHeader).indexOf(foldExactHeader(applied.columns.date));
	return index >= 0 ? [index] : [];
}

/**
 * Parse a file through a mapping the user designated and this instance remembered.
 *
 * ## Deliberately NOT in `csvProfileParsers`
 *
 * Every other profile is chosen by looking at the header row. This one is chosen because a row
 * exists in the database for this user and this header shape, which is a fact the parser has no
 * access to and must not acquire: `parseCsvTransactions` reaching Prisma is what made it
 * unbundlable and put the profile parsers out of a fuzzer's reach entirely.
 *
 * Keeping it out of the registry also makes "a mapping is never auto-detected" STRUCTURAL rather
 * than a consequence of list order. Registered after `generic`, whose match returns true for
 * everything, it would be unreachable by `auto` today and reachable the day somebody reorders the
 * list, with no test able to tell the difference.
 *
 * ## Every guard here is defence in depth, and that is not a reason to drop one
 *
 * The route resolves the mapping, checks the verdict and only calls this on `recognised`. So in
 * the ordinary world the two refusals below are unreachable. They exist because a mapping is a
 * stored record that outlives the code that wrote it: a backup restored from a version before the
 * validator, a future caller that skips the verdict, a row edited in the database. Refusing loudly
 * is the difference between a bug and a silent wrong import, and a wrong mapping does not import
 * one bad row, it decides which column is money for every row of every future file of this shape.
 */
export function parseMappedRows({
	rows,
	categorizationRules,
	columnMapping,
	hasHeaderRow,
	currencyIndex,
	dateOrder,
	amountSign,
	signedByFormat,
	onlyCurrency,
	exponent
}: MappedParseInput): CsvImportResult {
	const headerRefusals: CsvRefusal[] = [];
	// The user's answer, not a guess. A header row of plausible values is indistinguishable from a
	// data row, so nothing here can work it out; `false` arrives from « la première ligne contient
	// des données ».
	const headerRow = hasHeaderRow !== false;
	// A headerless file has no names, so its columns are keyed by POSITION (#1202). Line 1 is a
	// transaction: keyed by its text, two equal cells made one key and the record kept the LAST, so
	// a designated column was stored from its equal neighbour. Gated on the header answer rather
	// than on `matchBy`, because a restored positional mapping can meet a file that has a header
	// row, whose names still declare its currency (#1202's pass, finding 1).
	const headers = headerRow
		? rows[0].cells.map(foldExactHeader)
		: rows[0].cells.map((_, index) => `#${index + 1}`);

	// A duplicated header is STILL a refusal, for the reason `generic` records: `toRecord` assigns
	// `record[header] = row[index]`, so a later duplicate OVERWRITES an earlier one and the last
	// column silently wins. It matters MORE here, because a mapping resolves by name.
	//
	// Only when there IS a header row. Run against a headerless file this reads a TRANSACTION, so
	// a statement whose first line happens to repeat a value in two columns — an amount equal to a
	// balance, two blank cells — would be refused whole, for a header defect the file does not
	// have. Its columns are keyed by position (`headers` above), so line 1's text names nothing.
	if (headerRow)
		for (const header of getDuplicateHeaders(headers))
			addRefusal(
				headerRefusals,
				{ kind: 'header' },
				{
					code: 'duplicate-column',
					column: duplicatedHeaderSpellings(rows[0].cells, headers, header)
						.map(refusalCellValue)
						.join(', ')
				}
			);

	const verdict = resolveMappedColumns(
		columnMapping,
		headerRow ? rows[0].cells : headers,
		headerRefusals
	);

	// AFTER the columns resolved, because the detector needs to know which one is the amount, and
	// BEFORE any row is read, because it is a fact about the whole file. A user who designates the
	// magnitude column of a file whose direction lives in a sibling column would otherwise import
	// every row as income, which is the defect #320 measured on the unmapped path. Designating a
	// column is not evidence that the file can be read.
	if (verdict) {
		const indicatorColumn = detectSignIndicatorColumn(
			headers,
			datedAmountRows(
				rows,
				headers,
				firstDataRowIndex(hasHeaderRow),
				verdict.columns.date,
				dateOrder
			),
			verdict.columns.amount
		);
		if (indicatorColumn)
			addRefusal(
				headerRefusals,
				{ kind: 'header' },
				{ code: indicatorColumn.code, column: refusalCellValue(indicatorColumn.column) }
			);

		// The sibling shape #320's detector cannot see, for the reason its own first condition
		// gives: a `Debit` column is ALREADY signed, so "every parsable amount is >= 0" is false
		// and it returns null. The file was then read and its credit rows rejected one at a time,
		// on the run that also MEMORISES the mapping, so a month of income went missing and kept
		// going missing, unattended. Refusing does not let the file import; it makes the loss loud
		// until the role set can express a pair. See #343.
		const complementColumn = detectComplementAmountColumn(
			headers,
			rows,
			verdict.columns.amount,
			firstDataRowIndex(hasHeaderRow)
		);
		if (complementColumn)
			addRefusal(
				headerRefusals,
				{ kind: 'header' },
				{
					code: 'amount-split-across-columns',
					// BOTH columns, in file order, in the file's OWN spelling. `headers` is folded for
					// matching and quoting the folded form sent a user looking for « zone 10 » in a
					// file whose header reads `Zone 10`: folding is an internal concern with no
					// business in a sentence someone reads against their statement.
					columns: namedPair(rows, headers, [verdict.columns.amount, complementColumn])
				}
			);
	}

	if (headerRefusals.length > 0 || !verdict) return refusedResult(rows, headerRefusals, headerRow);

	return parseResolvedRows({
		rows,
		hasHeaderRow,
		dateOrder,
		amountSign,
		signedByFormat,
		onlyCurrency,
		exponent,
		headers,
		columns: verdict.columns,
		// Every declaring column, the same ones `generic` reads (`currencyColumnsIn`, #600 F3). A
		// headerless file has no names to declare by, so its declaration is the column the member
		// designated (#1213), keyed `#n` like every headerless column.
		// #1262: with a header row the designated column declares too, beside the named ones.
		currencyColumns: [
			...new Set([
				...(headerRow ? currencyColumnsIn(headers) : []),
				...(currencyIndex === undefined ? [] : [headers[currencyIndex]])
			])
		].filter((name) => name !== undefined),
		profile: 'mapped',
		categorizationRules
	});
}

/**
 * Two columns named as the FILE writes them, in file order, quoted for a sentence.
 *
 * `headers` is folded for matching; a refusal that names a column is read by someone scanning their
 * own statement for it, so the two must not be the same string. File order rather than designation
 * order, so the sentence reads left to right the way the columns sit in the file.
 */
function namedPair(rows: ParsedCsvRow[], headers: string[], folded: [string, string]): string {
	const indices = folded.map((name) => headers.indexOf(name)).sort((a, b) => a - b);
	return indices
		.map((index) => `« ${refusalCellValue((rows[0].cells[index] ?? '').trim())} »`)
		.join(' et ');
}

/**
 * The mapping's four columns as FOLDED names, or null with the refusal already recorded.
 *
 * Folded here rather than in `applyColumnMapping`, which returns the file's own spelling on
 * purpose: the recap screen shows the user the header as their bank writes it, and the row record
 * is keyed by the folded one. Two consumers, two forms, one fold.
 */
function resolveMappedColumns(
	mapping: UntrustedColumnMapping | undefined,
	rawHeaders: string[],
	refusals: CsvRefusal[]
): { columns: { date: string; label: string; amount: string; category: string | null } } | null {
	if (!mapping) {
		addRefusal(refusals, { kind: 'header' }, { code: 'mapping-invalid', reason: 'mapping-absent' });
		return null;
	}

	const validity = validateColumnMapping(mapping);
	if (!validity.ok) {
		addRefusal(
			refusals,
			{ kind: 'header' },
			{ code: 'mapping-invalid', reason: validity.reason.code }
		);
		return null;
	}

	const applied = applyColumnMapping(mapping, rawHeaders);
	if (applied.kind !== 'recognised') {
		// The lost roles, named in row order, because a user told "your mapping no longer fits" has
		// nowhere to go and a user told "the label column is gone" knows exactly what to redesignate.
		// On `lost`, every role the mapping carries is gone, so the message names all of them
		// rather than saying "the mapping". Computed from the MAPPING rather than hardcoded: a
		// mapping with no category must not claim a category column disappeared.
		const mappedRoles = MAPPING_ROLES.filter((role) => mappedRoleIsSet(mapping, role));
		const lost = applied.kind === 'partial' ? applied.lostRoles : mappedRoles;
		addRefusal(refusals, { kind: 'header' }, { code: 'mapping-columns-missing', roles: [...lost] });
		return null;
	}

	const { date, label, amount, category } = applied.columns;
	// `recognised` guarantees the three required roles resolved, which is what makes these
	// assertions safe rather than optimistic: `applyColumnMapping` returns `partial` or `lost`
	// whenever any mapped role is missing.
	return {
		columns: {
			date: foldExactHeader(date as string),
			label: foldExactHeader(label as string),
			amount: foldExactHeader(amount as string),
			category: category === null ? null : foldExactHeader(category)
		}
	};
}

/** Whether the mapping actually carries this role, in whichever space it uses. */
function mappedRoleIsSet(mapping: UntrustedColumnMapping, role: MappingRole): boolean {
	const names: Record<MappingRole, string | null> = {
		date: mapping.dateColumn,
		label: mapping.labelColumn,
		amount: mapping.amountColumn,
		category: mapping.categoryColumn
	};
	const indices: Record<MappingRole, number | null> = {
		date: mapping.dateIndex,
		label: mapping.labelIndex,
		amount: mapping.amountIndex,
		category: mapping.categoryIndex
	};
	return mapping.matchBy === 'name' ? names[role] !== null : indices[role] !== null;
}

function refusedResult(
	rows: ParsedCsvRow[],
	refusals: CsvRefusal[],
	headerRow: boolean
): CsvImportResult {
	return {
		transactions: [],
		invalidRows: refusals,
		summary: buildSummary({
			profile: 'mapped',
			// The user's answer, not a constant. `parseResolvedRows` already reads every line of a
			// headerless file as data; this path subtracted a title row it had been told was not
			// there, so a refused three-line statement reported two.
			totalRows: headerRow ? rows.length - 1 : rows.length,
			validRows: 0,
			// Scoped to the header or to the mapping, never to a row: this path returns before a
			// single line is read.
			invalidRows: 0,
			fileLevelRefusals: refusals.length,
			duplicateRows: 0,
			totalDebitCents: 0,
			totalCreditCents: 0,
			dates: []
		})
	};
}
