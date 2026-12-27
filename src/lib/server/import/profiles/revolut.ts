import { validateTransaction } from '$lib/domain/transaction';
import { applyCategorizationRules } from '$lib/server/categorization/rules';
import type {
	CsvImportResult,
	CsvProfileParseInput,
	ImportedTransaction,
	ImportedTransactionType
} from '../types';
import type { CsvRefusal } from '../refusals';
import {
	addRefusal,
	buildSummary,
	emptyResult,
	readRowDate,
	normalizeHeaderCells,
	toRecord
} from '../utils/csv';
import { parseAmountCents } from '../utils/money';
import {
	buildCsvFields,
	buildNotes,
	firstPresent,
	buildPreviewRowId,
	hasStrandedControlCharacter,
	refusalCellValue,
	sanitizeImportedText,
	UNCLASSIFIED_CATEGORY
} from '../utils/safety';
import { foldComparableHeader } from '../utils/encoding';
import {
	acceptedDeclarations,
	currencyOfCell,
	importableDenomination
} from '../currencyDeclaration';
import { separateFees, type RevolutMovement } from './revolutFees';

/**
 * Revolut's ten columns, in the spellings this profile accepts.
 *
 * The French name stays CANONICAL: `normalizeRevolutRecord` rewrites whichever spelling the
 * file used back to it, so everything downstream reads `record['Date de fin']` unchanged and
 * this widening touches the matcher and nothing else.
 *
 * **The English spellings are not a nicety.** Revolut is the one international bank this
 * application claims to support, and before this it only worked if the user happened to
 * download their statement from a French locale account. An English export was refused with
 * nine `Colonne non autorisée` lines.
 *
 * Confirmed against parsers that read real files rather than against a guess: `tarioch/
 * beancounttools` lists these ten names in this order, and `mlaitinen/ofxstatement-revolut`
 * tests `line[c["State"]] != "COMPLETED"`.
 */
const REVOLUT_COLUMNS: Array<{ canonical: string; spellings: string[] }> = [
	{ canonical: 'Type', spellings: ['Type'] },
	{ canonical: 'Produit', spellings: ['Produit', 'Product'] },
	{ canonical: 'Date de début', spellings: ['Date de début', 'Started Date'] },
	{ canonical: 'Date de fin', spellings: ['Date de fin', 'Completed Date'] },
	{ canonical: 'Description', spellings: ['Description'] },
	{ canonical: 'Montant', spellings: ['Montant', 'Amount'] },
	{ canonical: 'Frais', spellings: ['Frais', 'Fee'] },
	{ canonical: 'Devise', spellings: ['Devise', 'Currency'] },
	{ canonical: 'État', spellings: ['État', 'State'] },
	{ canonical: 'Solde', spellings: ['Solde', 'Balance'] }
];

export const REVOLUT_HEADERS = REVOLUT_COLUMNS.map((column) => column.canonical);

/** Every accepted spelling, folded, to the canonical name it stands for. */
const SPELLING_TO_CANONICAL = new Map(
	REVOLUT_COLUMNS.flatMap((column) =>
		column.spellings.map((spelling) => [foldComparableHeader(spelling), column.canonical])
	)
);

/**
 * The two columns this profile can take a date from, in the order it tries them.
 *
 * CANONICAL names, which is what the row loop reads: `normalizeRevolutRecord` has already
 * rewritten `Completed Date` to `Date de fin` by then. Same one-definition reason as
 * `BANQUE_POPULAIRE_DATE_COLUMNS`, and it replaces two hand-typed copies below.
 */
export const REVOLUT_DATE_COLUMNS = ['Date de fin', 'Date de début'];

const REVOLUT_METADATA_FIELDS = [
	'Type',
	'Produit',
	'Date de début',
	'Date de fin',
	'Frais',
	'Devise',
	'État',
	'Solde'
];

/** The two REVOLUT_METADATA_FIELDS that hold a signed amount: exempted from
 *  `sanitizeImportedText` so a negative fee or balance keeps its leading `-`. */
const REVOLUT_AMOUNT_FIELDS = new Set(['Frais', 'Solde']);

/**
 * What a fee's own row is called. A constant and never a translation: the deduplication key holds
 * the label, so a second language would import the same fee twice. Without the merchant or the bank,
 * because rules match on the label: a rule filing « To Alice » or « Revolut » as a transfer would
 * take the fee out of spending. The merchant is in the row's notes.
 */
const FEE_LABEL = 'Frais bancaires';

/**
 * ORDER IS NO LONGER LOAD BEARING, and that is a deliberate second change.
 *
 * The issue that prompted this warned that a matcher keyed on exact ordered equality will keep
 * breaking, because Revolut has changed its export across regions and over time. Nothing
 * downstream ever depended on the order: `normalizeRevolutRecord` builds a record by NAME and
 * every read is `record['Date de fin']` and friends. Only this function imposed it.
 *
 * The ten names are required to be present exactly once each, so a file is still refused if it
 * is missing a column, carries a duplicate, or has a different count.
 *
 * WHAT THIS STILL DOES NOT ACCEPT, stated so the fix is not read as more than it is: Revolut's
 * NINE column, semicolon separated `amount_debit` / `amount_credit` variant is a different
 * format, not a reordering, and it needs a stated sign rule. It is out of scope here.
 */
export function matchesRevolutHeader(headers: string[]): boolean {
	const normalizedHeaders = normalizeHeaderCells(headers).map(foldComparableHeader);
	if (normalizedHeaders.length !== REVOLUT_COLUMNS.length) return false;
	const canonicals = new Set(
		normalizedHeaders
			.map((header) => SPELLING_TO_CANONICAL.get(header))
			.filter((canonical): canonical is string => canonical !== undefined)
	);
	// Ten headers that resolve to ten DISTINCT canonical names. The count check above plus this
	// one together rule out a duplicate (which would shrink the set) and an unknown column
	// (which `filter` drops, also shrinking it), so no third clause is needed.
	return canonicals.size === REVOLUT_COLUMNS.length;
}

/**
 * Where this file's dates are, as indices. See `CsvProfileParser.dateColumns`.
 *
 * Resolved through `SPELLING_TO_CANONICAL`, never by looking for the canonical name in the
 * header: an English export writes `Completed Date`, and a declaration that searched for
 * `Date de fin` would find nothing and silently decline to decide the order for every
 * non-French Revolut file. That is the one profile where the fold is a RENAME rather than a
 * normalisation, and it is the reason this interface is declared in indices.
 */
export function revolutDateColumns(headers: string[]): number[] {
	const canonicals = normalizeHeaderCells(headers).map((header) =>
		SPELLING_TO_CANONICAL.get(foldComparableHeader(header))
	);
	return REVOLUT_DATE_COLUMNS.map((column) => canonicals.indexOf(column)).filter(
		(index) => index >= 0
	);
}

export function parseRevolutRows({
	rows,
	categorizationRules,
	dateOrder,
	onlyCurrency,
	now
}: CsvProfileParseInput): CsvImportResult {
	const headers = normalizeHeaderCells(rows[0].cells);
	if (!matchesRevolutHeader(headers)) {
		return emptyResult(
			[{ code: 'header-not-recognized', profile: 'Revolut' }],
			'revolut',
			rows.length - 1
		);
	}

	const transactions: ImportedTransaction[] = [];
	const refusals: CsvRefusal[] = [];
	// Kept at zero and still reported: within one file nothing is a duplicate any more, and
	// saying so in the summary is what stops a reader inferring the counter was forgotten.
	const duplicateRows = 0;
	// One per LINE imported, which a line giving its amount and its fee as two rows is once.
	const validDates: string[] = [];

	// THE FILE'S DECLARATION, read off every row of the right width before any row is judged, so a
	// row refused below for its state, date or amount still declares (#600, contradiction pass F2).
	// Through `currencyOfCell`, the same reading the row loop applies. See `currencyDeclaration.ts`.
	const declaredCurrencies = acceptedDeclarations(
		rows
			.slice(1)
			.filter((parsedRow) => parsedRow.cells.length === headers.length)
			.map((parsedRow) => normalizeRevolutRecord(toRecord(headers, parsedRow.cells)).Devise ?? '')
	);

	const fees = separateFees(revolutMovements(rows, headers));

	rows.slice(1).forEach((parsedRow) => {
		const row = parsedRow.cells;
		const line = parsedRow.line;
		if (row.length !== headers.length) {
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'bad-column-count', expected: headers.length, actual: row.length },
				'colonnes'
			);
			return;
		}

		const record = normalizeRevolutRecord(toRecord(headers, row));
		const state = sanitizeImportedText(record['État'] ?? '');
		const currency = sanitizeImportedText(record.Devise ?? '');

		if (!isCompletedState(state)) {
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'state-not-completed', state: refusalCellValue(state) },
				'État'
			);
			return;
		}

		// `currencyOfCell`, the one reading of a currency cell shared with `generic` and `mapped`
		// (#600, F4): Revolut writes `EUR`, and a file saying `€` or `Euro` is read the same way. Any
		// importable code passes (#1454); a mixed file is refused as a whole by `csv.ts`.
		const declaredCurrency = currencyOfCell(currency);
		if (
			declaredCurrency &&
			onlyCurrency &&
			importableDenomination(declaredCurrency) &&
			declaredCurrency !== onlyCurrency
		) {
			// #1454: a pocket in another currency than the destination's, listed with the way to add it.
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'other-currency', currency: declaredCurrency },
				'Devise'
			);
			return;
		}
		const denomination = declaredCurrency ? importableDenomination(declaredCurrency) : null;
		if (!declaredCurrency || !denomination) {
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'unsupported-currency', currency: refusalCellValue(currency) },
				'Devise'
			);
			return;
		}

		// `readRowDate` names `Date de fin` and the first present cell for an unreadable date, as
		// this profile always did, and the column actually read for a year outside the storable
		// range (#758).
		const dateReading = readRowDate(
			REVOLUT_DATE_COLUMNS.map((column) => ({ column, value: record[column] })),
			dateOrder,
			now
		);
		if (dateReading.kind === 'refused') {
			addRefusal(refusals, { kind: 'row', line }, dateReading.fact, dateReading.fact.column);
			return;
		}
		const date = dateReading.date;

		const amountCents = parseAmountCents(record.Montant ?? '', denomination.exponent);
		if (amountCents === null) {
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'invalid-amount', column: 'Montant' },
				'Montant'
			);
			return;
		}

		// A line of amount zero is a fee alone when its balance proves the fee was taken (#1659).
		const separateFee = fees.get(line);
		if (amountCents === 0 && !separateFee) {
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'zero-amount', column: 'Montant' },
				'Montant'
			);
			return;
		}

		const feeCents = firstPresent(record.Frais)
			? parseAmountCents(record.Frais ?? '', denomination.exponent)
			: null;
		if (feeCents === null && firstPresent(record.Frais)) {
			addRefusal(refusals, { kind: 'row', line }, { code: 'invalid-fee' }, 'Frais');
			return;
		}

		const balanceCents = firstPresent(record.Solde)
			? parseAmountCents(record.Solde ?? '', denomination.exponent)
			: null;
		if (balanceCents === null && firstPresent(record.Solde)) {
			addRefusal(refusals, { kind: 'row', line }, { code: 'invalid-balance' }, 'Solde');
			return;
		}

		// Checked on the RAW cell, before sanitizing strips it: #652, a control character reaching
		// a stored label crashes the write on PostgreSQL, and this refuses the row rather than
		// silently importing an altered one. See `hasStrandedControlCharacter`'s own docstring.
		if (hasStrandedControlCharacter(record.Description ?? '')) {
			addRefusal(refusals, { kind: 'row', line }, { code: 'control-character' }, 'Description');
			return;
		}
		const label = sanitizeImportedText(record.Description || 'Opération Revolut');
		const revolutType = sanitizeImportedText(record.Type ?? '');
		const product = sanitizeImportedText(record.Produit ?? '');
		const category = sanitizeImportedText(revolutType || 'Revolut');
		const type: ImportedTransactionType = amountCents >= 0 ? 'income' : 'expense';
		const absAmountCents = Math.abs(amountCents);
		// The ordinal is what makes two identical rows two transactions rather than one. The
		// in-file skip that used to sit here collapsed them and counted the second as a
		// duplicate, so a file carrying the same row twice imported one of them.
		const categorization = applyCategorizationRules({ label, category, type }, categorizationRules);
		// The Revolut operation type (the "Type" field) is never a business category:
		// it's applied only if a rule explicitly mapped it, otherwise it stays "to classify".
		const effectiveCategory = categorization.ruleId
			? categorization.category
			: UNCLASSIFIED_CATEGORY;
		const notes = buildNotes([
			record.Type,
			record.Produit,
			feeCents ? `Frais: ${record.Frais}` : ''
		]);

		const transaction: ImportedTransaction = {
			id: buildPreviewRowId('csv', line, date, label, absAmountCents),
			date,
			label,
			amountCents: absAmountCents,
			category: effectiveCategory,
			source: 'csv',
			// The `Devise` cell as the check above READ it, never the cell's raw text: a cell writing `€`
			// passed that check as EUR, and carrying `€` here would make the persist backstop compare
			// `€` with `EUR`. Carried out so the destination can be compared (#600).
			declaredCurrency,
			// #1500: the pocket's exponent, so 1200 yen is 1200 at 0.
			exponent: denomination.exponent,
			metadata: {
				reference: '',
				notes,
				type,
				bankOperationType: revolutType || undefined,
				revolutType: revolutType || undefined,
				revolutProduct: product || undefined,
				revolutCurrency: currency,
				revolutState: state,
				revolutFeeCents: feeCents ?? undefined,
				revolutBalanceCents: balanceCents ?? undefined,
				csvFields: buildCsvFields(record, REVOLUT_METADATA_FIELDS, REVOLUT_AMOUNT_FIELDS)
			}
		};
		const lineTransactions = amountCents === 0 ? [] : [transaction];
		if (separateFee)
			lineTransactions.push(feeRow(transaction, line, separateFee, categorizationRules));
		// The bound is read in the unit the amount was parsed in (#1451, #1500). Every row of the line
		// is judged before one is kept, so a line is imported whole or refused whole.
		for (const lineTransaction of lineTransactions) {
			const validation = validateTransaction(lineTransaction, denomination);
			if (!validation.ok) {
				addRefusal(
					refusals,
					{ kind: 'row', line },
					{
						code: 'transaction-invalid',
						violations: validation.violations
					}
				);
				return;
			}
		}
		validDates.push(date);
		transactions.push(...lineTransactions);
	});

	return {
		transactions,
		invalidRows: refusals,
		summary: {
			...buildSummary({
				profile: 'revolut',
				totalRows: rows.length - 1,
				validRows: validDates.length,
				invalidRows: refusals.length,
				fileLevelRefusals: 0,
				duplicateRows,
				dates: validDates
			}),
			declaredCurrencies
		}
	};
}

/**
 * The money of every completed row, for `separateFees`. A row that never completed moved no
 * balance and is left out, as is one in a currency the app cannot hold, whose balance is not
 * compared with any other; one whose width or currency cannot be read is `null`.
 */
function revolutMovements(
	rows: CsvProfileParseInput['rows'],
	headers: string[]
): Array<RevolutMovement | null> {
	return rows.slice(1).flatMap(({ cells, line }) => {
		if (cells.length !== headers.length) return [null];
		const record = normalizeRevolutRecord(toRecord(headers, cells));
		if (!isCompletedState(sanitizeImportedText(record['État'] ?? ''))) return [];
		const currency = currencyOfCell(sanitizeImportedText(record.Devise ?? ''));
		if (!currency) return [null];
		const denomination = importableDenomination(currency);
		if (!denomination) return [];
		const read = (cell = '') => parseAmountCents(cell, denomination.exponent);
		return [
			{
				line,
				chain: `${currency}|${sanitizeImportedText(record.Produit ?? '')}`,
				amount: read(record.Montant),
				fee: firstPresent(record.Frais) ? read(record.Frais) : 0,
				balance: read(record.Solde)
			}
		];
	});
}

/**
 * A fee taken on top of the amount, as a row beside the one that carried it (#1659). The original is
 * never changed, so it keeps its deduplication key and importing the same statement again adds only
 * the fees an earlier import left out.
 */
function feeRow(
	original: ImportedTransaction,
	line: number,
	feeCents: number,
	categorizationRules: CsvProfileParseInput['categorizationRules']
): ImportedTransaction {
	const type: ImportedTransactionType = feeCents < 0 ? 'expense' : 'income';
	const amountCents = Math.abs(feeCents);
	const { category } = applyCategorizationRules(
		{ label: FEE_LABEL, category: UNCLASSIFIED_CATEGORY, type },
		categorizationRules
	);
	return {
		...original,
		id: buildPreviewRowId('csv', line, original.date, FEE_LABEL, amountCents),
		label: FEE_LABEL,
		amountCents,
		category,
		separateFee: true,
		metadata: {
			...original.metadata,
			type,
			notes: buildNotes([original.label, original.metadata.notes])
		}
	};
}

function normalizeRevolutRecord(record: Record<string, string>): Record<string, string> {
	const normalized: Record<string, string> = {};
	for (const [key, value] of Object.entries(record)) {
		// Any accepted spelling, French or English, becomes the canonical French key, so every
		// read below this line is unchanged by the widening.
		const canonical = SPELLING_TO_CANONICAL.get(foldComparableHeader(key));
		normalized[canonical ?? key] = value;
	}
	return normalized;
}

/**
 * The header is only half the defect.
 *
 * An English export writes `COMPLETED` in the State column, so a file whose header now matches
 * would still have had every row refused as `état Revolut non terminé`. The two halves fail
 * independently and are therefore break checked independently.
 *
 * An allow list of two values, not a pattern: anything else is still refused, which is the
 * point of the column. `foldComparableHeader` folds case and diacritics, so `Terminé`,
 * `TERMINE`, `Completed` and `COMPLETED` all land here.
 */
const COMPLETED_STATES = new Set(['termine', 'completed']);

function isCompletedState(value: string): boolean {
	return COMPLETED_STATES.has(foldComparableHeader(value));
}
