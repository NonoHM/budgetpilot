import { DEFAULT_CURRENCY, DEFAULT_EXPONENT } from '$lib/domain/money';
import { validateTransaction } from '$lib/domain/transaction';
import { applyCategorizationRules } from '$lib/server/categorization/rules';
import type {
	CsvImportResult,
	CsvProfileParseInput,
	ImportedTransaction,
	ImportedTransactionType
} from '../types';
import type { CsvRefusal, CsvRefusalFact } from '../refusals';
import {
	addRefusal,
	buildSummary,
	emptyResult,
	isIgnorableBankingRow,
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
	sanitizeImportedText,
	UNCLASSIFIED_CATEGORY
} from '../utils/safety';

export const BANQUE_POPULAIRE_HEADERS = [
	'Date de comptabilisation',
	'Libelle simplifie',
	'Libelle operation',
	'Reference',
	'Informations complementaires',
	'Type operation',
	'Categorie',
	'Sous categorie',
	'Debit',
	'Credit',
	'Date operation',
	'Date de valeur',
	'Pointage operation'
];

/** The two BANQUE_POPULAIRE_HEADERS that hold a signed amount: exempted from
 *  `sanitizeImportedText` so a negative debit or credit keeps its leading `-`. */
const BANQUE_POPULAIRE_AMOUNT_FIELDS = new Set(['Debit', 'Credit']);

/**
 * The three columns this profile can take a date from, in the order it tries them.
 *
 * ONE definition, read by the row loop's `readRowDate` (which also names the cell a refusal shows) and by the
 * date-column declaration below. It used to be typed out
 * at the first two, which is the copied-constant shape: the third use is what turns it into a
 * constant rather than a coincidence that they agreed.
 *
 * The order matters to the row loop (it is a preference) and does not matter to the declaration
 * (which reads all three whatever the order), so one array serves both.
 */
export const BANQUE_POPULAIRE_DATE_COLUMNS = [
	'Date operation',
	'Date de comptabilisation',
	'Date de valeur'
];

export function matchesBanquePopulaireHeader(headers: string[]): boolean {
	const normalizedHeaders = normalizeHeaderCells(headers);
	return (
		normalizedHeaders.length === BANQUE_POPULAIRE_HEADERS.length &&
		normalizedHeaders.every((header, index) => header.trim() === BANQUE_POPULAIRE_HEADERS[index])
	);
}

/**
 * Where this file's dates are, as indices. See `CsvProfileParser.dateColumns`.
 *
 * `normalizeHeaderCells` is the same normalisation `matchesBanquePopulaireHeader` and the row
 * loop apply, so the three agree about which cell is which by calling one function rather than
 * by three of them being written the same way.
 */
export function banquePopulaireDateColumns(headers: string[]): number[] {
	const normalized = normalizeHeaderCells(headers);
	return BANQUE_POPULAIRE_DATE_COLUMNS.map((column) => normalized.indexOf(column)).filter(
		(index) => index >= 0
	);
}

export function parseBanquePopulaireRows({
	rows,
	categorizationRules,
	dateOrder,
	exponent = DEFAULT_EXPONENT
}: CsvProfileParseInput): CsvImportResult {
	const headers = normalizeHeaderCells(rows[0].cells);
	if (!matchesBanquePopulaireHeader(headers)) {
		return emptyResult(
			[{ code: 'header-not-recognized', profile: 'Banque Populaire' }],
			'banque-populaire',
			rows.length - 1
		);
	}

	const transactions: ImportedTransaction[] = [];
	const refusals: CsvRefusal[] = [];
	// Kept at zero and still reported: within one file nothing is a duplicate any more, and
	// saying so in the summary is what stops a reader inferring the counter was forgotten.
	const duplicateRows = 0;
	// Footer lines we RECOGNISED and skipped, tallied rather than derived from `refusals`
	// afterwards, for the reason `maison-v2` gives about its own ungroupable lines: a count the
	// loop keeps is a tally, a count reconstructed from a list is a guess about that list.
	//
	// A bank footer is not a row that failed. It is a line the parser read correctly and had
	// nothing to import from, so it is neither a valid row nor an invalid one, and it leaves the
	// partition by leaving `totalRows`. It stays in `refusals` so the summary can still LIST it:
	// counting it as a defect and hiding it entirely are the two ways to be wrong about it.
	let ignoredFooterRows = 0;
	let totalDebitCents = 0;
	let totalCreditCents = 0;
	const validDates: string[] = [];

	rows.slice(1).forEach((parsedRow) => {
		const row = parsedRow.cells;
		const line = parsedRow.line;
		if (row.length !== headers.length) {
			if (isIgnorableBankingRow(row)) {
				addRefusal(refusals, { kind: 'row', line }, { code: 'footer-ignored' }, 'line');
				ignoredFooterRows += 1;
				return;
			}

			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'bad-column-count', expected: headers.length, actual: row.length },
				'colonnes'
			);
			return;
		}

		const record = toRecord(headers, row);
		const dateReading = readRowDate(
			BANQUE_POPULAIRE_DATE_COLUMNS.map((column) => ({ column, value: record[column] })),
			dateOrder
		);
		/**
		 * The date, checked HERE rather than left to `validateTransaction` at the bottom.
		 *
		 * It used to fall through. `normalizeFirstValidDate` (since replaced by `readRowDate`) returned
		 * its best effort whatever happened, so an unreadable date reached the validator and came back as
		 * `transaction-invalid` carrying `invalid-iso-date` — a violation with no column, no
		 * field and no expected form, rendered as « date ISO invalide ». The other three profiles
		 * all guarded their date and emitted `invalid-date`, so this profile alone said something
		 * different for the same event, and it is the profile whose files can least afford it:
		 * a Banque Populaire statement splits money across two columns, so a run that imports
		 * nothing also trips the split guard at the route, which suppresses the designation
		 * offer. Every other rescue is legitimately unavailable and the sentence is all there is.
		 *
		 * Measured through the route at 1280 before this guard: eight rows, eight identical
		 * « date ISO invalide », the « Champ » column empty, and no next action on the screen.
		 *
		 * `readRowDate` now owns both refusals: an unreadable date names `Date operation` and the
		 * first present cell as this guard did, and a year outside the storable range names the
		 * column the date was actually read from (#758).
		 */
		if (dateReading.kind === 'refused') {
			addRefusal(refusals, { kind: 'row', line }, dateReading.fact, dateReading.fact.column);
			return;
		}
		const date = dateReading.date;
		const rawLabel = firstPresent(
			record['Libelle simplifie'],
			record['Libelle operation'],
			record['Type operation']
		);
		// Checked on the RAW cell, before sanitizing strips it: #652, a control character reaching
		// a stored label crashes the write on PostgreSQL, and this refuses the row rather than
		// silently importing an altered one. See `hasStrandedControlCharacter`'s own docstring.
		if (hasStrandedControlCharacter(rawLabel)) {
			addRefusal(
				refusals,
				{ kind: 'row', line },
				{ code: 'control-character' },
				'Libelle simplifie'
			);
			return;
		}
		const label = sanitizeImportedText(rawLabel || 'Opération Banque Populaire');
		const banquePopulaireCategory = sanitizeImportedText(
			firstPresent(record.Categorie, record['Sous categorie']) || 'Autre'
		);
		const subcategory = sanitizeImportedText(record['Sous categorie'] ?? '');
		const reference = sanitizeImportedText(record.Reference ?? '');
		const notes = buildNotes([
			record['Libelle operation'],
			record['Informations complementaires'],
			record.Reference,
			record['Type operation'],
			record['Pointage operation'],
			subcategory ? `Sous-catégorie: ${subcategory}` : ''
		]);
		const amount = parseBanquePopulaireAmount(record.Debit ?? '', record.Credit ?? '', exponent);

		if (!amount.ok) {
			addRefusal(refusals, { kind: 'row', line }, amount.fact, amount.field);
			return;
		}

		// The ordinal is what makes two identical rows two transactions rather than one. The
		// in-file skip that used to sit here collapsed them and counted the second as a
		// duplicate, so a file carrying the same row twice imported one of them.
		const categorization = applyCategorizationRules(
			{ label, category: banquePopulaireCategory, type: amount.type },
			categorizationRules
		);
		// The bank operation type (BP's "Categorie" field) is never a business category:
		// it's applied only if a rule explicitly mapped it, otherwise it stays "to classify".
		const category = categorization.ruleId ? categorization.category : UNCLASSIFIED_CATEGORY;

		const transaction: ImportedTransaction = {
			id: buildPreviewRowId('csv', line, date, label, amount.amountCents),
			date,
			label,
			amountCents: amount.amountCents,
			category,
			source: 'csv',
			// #1500: no currency in this format, so read at the destination's exponent.
			exponent,
			metadata: {
				reference,
				notes,
				type: amount.type,
				bankOperationType: banquePopulaireCategory,
				banquePopulaireCategory,
				subcategory: subcategory || undefined,
				csvFields: buildCsvFields(record, BANQUE_POPULAIRE_HEADERS, BANQUE_POPULAIRE_AMOUNT_FIELDS)
			}
		};
		// The bound is read in the unit the amount was parsed in (#1451, #1500).
		const validation = validateTransaction(transaction, {
			currency: DEFAULT_CURRENCY,
			exponent
		});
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

		if (amount.type === 'expense') totalDebitCents += amount.amountCents;
		if (amount.type === 'income') totalCreditCents += amount.amountCents;
		validDates.push(date);
		transactions.push(transaction);
	});

	return {
		transactions,
		invalidRows: refusals,
		summary: buildSummary({
			profile: 'banque-populaire',
			// The footers are out of both sides. A statement with thirty transactions and a balance
			// line reads « 30 lignes lues », which is what the user counted in their spreadsheet.
			totalRows: rows.length - 1 - ignoredFooterRows,
			validRows: transactions.length,
			invalidRows: refusals.length - ignoredFooterRows,
			fileLevelRefusals: 0,
			duplicateRows,
			totalDebitCents,
			totalCreditCents,
			dates: validDates
		})
	};
}

type BanquePopulaireAmountResult =
	| {
			ok: true;
			amountCents: number;
			type: ImportedTransactionType;
	  }
	| {
			ok: false;
			fact: CsvRefusalFact;
			field: string;
	  };

function parseBanquePopulaireAmount(
	debit: string,
	credit: string,
	exponent: number
): BanquePopulaireAmountResult {
	const hasDebit = debit.trim() !== '';
	const hasCredit = credit.trim() !== '';
	if (!hasDebit && !hasCredit)
		return { ok: false, fact: { code: 'debit-credit-empty' }, field: 'Debit/Credit' };
	if (hasDebit && hasCredit)
		return { ok: false, fact: { code: 'debit-credit-both' }, field: 'Debit/Credit' };

	const parsedAmount = parseAmountCents(hasDebit ? debit : credit, exponent);
	if (parsedAmount === null)
		return {
			ok: false,
			fact: { code: 'invalid-amount', column: hasDebit ? 'Debit' : 'Credit' },
			field: hasDebit ? 'Debit' : 'Credit'
		};
	if (parsedAmount === 0)
		return {
			ok: false,
			fact: { code: 'zero-amount', column: hasDebit ? 'Debit' : 'Credit' },
			field: hasDebit ? 'Debit' : 'Credit'
		};

	// #1319. A negative credit says money out in the money-in column: refused, never flipped.
	if (hasCredit && parsedAmount < 0)
		return {
			ok: false,
			fact: { code: 'amount-sign-against-column', column: 'Credit' },
			field: 'Credit'
		};

	if (hasDebit) {
		return { ok: true, amountCents: Math.abs(parsedAmount), type: 'expense' };
	}

	return { ok: true, amountCents: Math.abs(parsedAmount), type: 'income' };
}
