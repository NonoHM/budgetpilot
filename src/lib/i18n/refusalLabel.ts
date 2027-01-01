import * as m from '$lib/paraglide/messages';
import {
	MAX_YEARS_AHEAD,
	STORABLE_YEARS,
	type TransactionValidationCode
} from '$lib/domain/transaction';
import type { CsvRefusalFact, CsvRefusalScope } from '$lib/server/import/refusals';
import { getLocale } from '$lib/paraglide/runtime';
import { fileSizeText } from './fileSize';
import { roleLabel } from '$lib/domain/columnMappingLabels';
import { DESIGNATION_ROLES, type DesignationRole } from '$lib/domain/mappingRoles';

/**
 * The range a « year out of range » sentence names, read from the ONE definition rather than typed
 * into the catalogue, so the sentence cannot state a range the check does not apply. As strings,
 * so no locale inserts a thousands separator into a year (« 1 000 »).
 */
export const STORABLE_YEAR_BOUNDS = {
	first: String(STORABLE_YEARS.first),
	last: String(STORABLE_YEARS.last)
};

/**
 * The only place a CSV refusal becomes language.
 *
 * A parser produces a structured fact and never a sentence, so this module is the whole of
 * the other half: every refusal a user reads is rendered here, from the catalogue, in the
 * negotiated locale. It lives in its own module rather than inside `+page.svelte` so that a
 * spec can call it directly, and so the column mapping path can reuse it without rendering a
 * page.
 *
 * None of the three functions below has a `default` arm, and that absence is the enforcement:
 * a code added to either union without a message here fails to compile. The old lookup table
 * this replaces did the opposite, falling back to the raw French string, which is how twelve
 * producers came to have no translation at all and one translation came to match no producer.
 */

/**
 * A domain violation, as produced by `validateTransaction`. Joined by
 * `import_refusal_transaction_invalid` in the order the validator pushed them, which is what
 * makes today's rendered sentence identical to the `errors.join(', ')` it replaces.
 */
export function violationLabel(code: TransactionValidationCode): string {
	switch (code) {
		case 'id-required':
			return m.import_refusal_tx_id_required();
		case 'invalid-iso-date':
			return m.import_refusal_tx_invalid_iso_date();
		case 'date-out-of-range':
			return m.import_refusal_tx_date_out_of_range(STORABLE_YEAR_BOUNDS);
		case 'amount-cents-required':
			return m.import_refusal_tx_amount_cents_required();
		case 'zero-amount':
			return m.import_refusal_tx_zero_amount();
		case 'amount-too-large':
			return m.import_refusal_tx_amount_too_large();
		case 'invalid-type':
			return m.import_refusal_tx_invalid_type();
		case 'label-required':
			return m.import_refusal_tx_label_required();
		case 'label-too-long':
			return m.import_refusal_tx_label_too_long();
		case 'category-required':
			return m.import_refusal_tx_category_required();
		case 'category-too-long':
			return m.import_refusal_tx_category_too_long();
		case 'invalid-nature':
			return m.import_refusal_tx_invalid_nature();
	}
}

/**
 * What the table's first column shows when a refusal has no line to point at.
 *
 * A header or file scoped refusal is not about any row, so there is no number to print. It
 * renders the scope instead of a blank cell or the placeholder glyph: the scope is more
 * informative than either, and the glyph is an unresolved decision at seven other sites that
 * this deliberately does not add an eighth to. A row scoped refusal never reaches here; the
 * caller prints its real line.
 */
export function scopeLabel(scope: CsvRefusalScope): string {
	switch (scope.kind) {
		case 'file':
			return m.import_invalid_scope_file();
		case 'header':
			return m.import_invalid_scope_header();
		case 'row':
			return String(scope.line);
	}
}

/**
 * THE ONE CHOICE between a sentence quoting the cell it refused and the same sentence without it
 * (#692). A cell blank after trimming would quote as « «  » », which reads as a rendering fault
 * rather than as « this cell was empty », so the sentence drops the value instead. Every sentence
 * that quotes a refused cell and can meet a blank one goes through here, so the two variants
 * cannot drift apart per code.
 */
function withCellValue(
	value: string,
	quoting: (value: string) => string,
	withoutValue: () => string
): string {
	const trimmed = value.trim();
	return trimmed === '' ? withoutValue() : quoting(trimmed);
}

/**
 * What only the `mapped` caller knows and the fact itself does not carry: which column the USER
 * designated for the role the sentence is about. Optional, and consulted for exactly one code
 * today (see `mixed-date-order` below): every other rendering ignores it, so a caller that has
 * none may omit the argument rather than pass an empty object.
 */
export interface RefusalRenderContext {
	/**
	 * The date column's own display name, as the caller's `ColumnMapping` names it, or `null` when
	 * there is none to show: a headerless file is matched by POSITION and carries no column name at
	 * all (`mappingFromPostedIndices`'s `matchBy: 'position'` branch). Already bounded through
	 * `refusalCellValue` by the CALLER: this module renders language and does not itself reach into
	 * `$lib/server`, which a raw header cell lifted from the user's file would need.
	 */
	designatedDateColumn?: string | null;
}

export function refusalLabel(fact: CsvRefusalFact, context: RefusalRenderContext = {}): string {
	switch (fact.code) {
		case 'file-too-large':
			return m.import_refusal_file_too_large({ size: fileSizeText(fact.bytes, getLocale()) });
		case 'file-empty':
			return m.import_refusal_file_empty();
		case 'too-many-rows':
			return m.import_refusal_too_many_rows({ max: fact.max });
		case 'too-many-columns':
			return m.import_refusal_too_many_columns({ max: fact.max });
		case 'header-not-recognized':
			return m.import_refusal_header_not_recognized({ profile: fact.profile });
		case 'mixed-date-order':
			// #622's second defect: on the `mapped` path the user CHOSE this column, so the
			// sentence names it back rather than blaming « ce fichier » for that choice. The auto
			// path never has a designated column (a profile chose it), so it keeps the file-level
			// wording, and so does a headerless mapped file, which has no column name to show.
			return withCellValue(
				context.designatedDateColumn ?? '',
				(column) =>
					m.import_refusal_mixed_date_order_column({
						column,
						dayFirst: fact.dayFirst,
						monthFirst: fact.monthFirst
					}),
				() =>
					m.import_refusal_mixed_date_order({
						dayFirst: fact.dayFirst,
						monthFirst: fact.monthFirst
					})
			);
		case 'ambiguous-date-order':
			// Reached only when the route did not intercept the offer (a hand-crafted request, or a
			// client that dropped the `reading` payload): the sentence names the problem in words
			// rather than leaving a bare `error` field with nothing behind it.
			return m.import_refusal_ambiguous_date_order();
		case 'ambiguous-amount-sign':
			// The designation screen asks this on the Amount row; this sentence covers a caller that
			// did not, and names one cell so the reader can find the column.
			return m.import_refusal_ambiguous_amount_sign({ sample: fact.sample });
		case 'multi-account-file':
			// #485. `column` is not rendered here, same convention as `ambiguous-date-order`'s
			// unrendered `column`/`sample`: the route reads it to name the header when it builds the
			// offer, and this plain sentence covers the case where nothing downstream did.
			return m.import_refusal_multi_account_file();
		case 'ambiguous-account-column':
			// Reached only when the route did not intercept the offer, same convention as
			// `ambiguous-date-order` immediately above.
			return m.import_refusal_ambiguous_account_column();
		case 'unknown-column':
			return m.import_refusal_unknown_column({ column: fact.column });
		case 'duplicate-column':
			return m.import_refusal_duplicate_column({ column: fact.column });
		case 'missing-required-column':
			// Through `roleLabel`, which ALREADY EXISTED: it is the function the designation screen
			// has always used for these four words. A user was reading « Colonne requise absente:
			// date » on a French screen while the screen next door said « Date », one vocabulary in
			// two renderings, and the raw one was ours.
			//
			// Reusing it rather than adding four refusal-specific keys is the whole of the fix. Four
			// new keys would render correctly today and be free to drift tomorrow, because nothing
			// would tie « Montant » in a refusal to « Montant » on the screen the user is being sent
			// back to. One function cannot disagree with itself.
			return m.import_refusal_missing_required_column({ role: roleLabel(fact.role) });
		case 'bad-column-count':
			return m.import_refusal_bad_column_count({ actual: fact.actual, expected: fact.expected });
		case 'ambiguous-column-mapping':
			return m.import_refusal_ambiguous_column_mapping({
				role: roleLabel(fact.role),
				columns: fact.columns
			});
		case 'amount-sign-in-separate-column':
			return m.import_refusal_amount_sign_in_separate_column({ column: fact.column });
		case 'amount-sign-against-indicator':
			return m.import_refusal_amount_sign_against_indicator({ column: fact.column });
		case 'amount-split-across-columns':
			return m.import_refusal_amount_split_across_columns({ columns: fact.columns });
		case 'mapping-columns-missing':
			// Joined HERE rather than by the parser. A server side join decides a separator and a
			// language before the catalogue is reached, which is how the role codes travelled into
			// the sentence intact in the first place. A comma rather than a conjunction, because a
			// conjunction is a word and would be the same defect one layer out.
			return m.import_refusal_mapping_columns_missing({
				roles: fact.roles.map(roleLabel).join(', ')
			});
		case 'mapping-invalid':
			// `fact.reason` is deliberately not rendered: the user cannot act on
			// `roles-share-a-column`, and the sentence tells them what they CAN do. The payload
			// stays on the fact for the designation screen to use.
			return m.import_refusal_mapping_invalid();
		case 'invalid-date':
			return m.import_refusal_invalid_date({ value: fact.value });
		case 'date-out-of-range':
			return m.import_refusal_date_out_of_range({ value: fact.value, ...STORABLE_YEAR_BOUNDS });
		case 'date-too-far-ahead':
			return m.import_refusal_date_too_far_ahead({
				value: fact.value,
				years: MAX_YEARS_AHEAD.transaction
			});
		case 'invalid-amount':
			return m.import_refusal_invalid_amount();
		case 'ambiguous-decimal-separator':
			return m.import_refusal_ambiguous_decimal_separator();
		case 'zero-amount':
			return m.import_refusal_zero_amount();
		case 'amount-sign-against-column':
			return m.import_refusal_amount_sign_against_column();
		case 'invalid-total-amount':
			return m.import_refusal_invalid_total_amount();
		case 'type-amount-mismatch':
			return m.import_refusal_type_amount_mismatch();
		case 'invalid-nature':
			return m.import_refusal_invalid_nature();
		case 'invalid-fee':
			return m.import_refusal_invalid_fee();
		case 'invalid-balance':
			return m.import_refusal_invalid_balance();
		case 'unsupported-currency':
			// No bank in the sentence (#692): Revolut, the generic file and the designated file all
			// produce this code, and a sentence shared by several producers names none of them.
			return withCellValue(
				fact.currency,
				(currency) => m.import_refusal_unsupported_currency({ currency }),
				m.import_refusal_unsupported_currency_no_value
			);
		case 'other-currency':
			return m.import_refusal_other_currency({ currency: fact.currency });
		case 'declared-currency-mismatch':
			// The destination is not named: the screen that asks lists each account with its currency,
			// and « this account » had no referent there (#1510).
			return m.import_refusal_declared_currency_mismatch({ declared: fact.declared });
		case 'state-not-completed':
			// Revolut IS named here, because Revolut is this code's one producer. The state is shown
			// because it is the difference between « wait for it to settle » (pending) and « it will
			// never import » (reverted, declined), and it sits in Revolut's ninth column, past the
			// eight cells the row preview shows.
			return withCellValue(
				fact.state,
				(state) => m.import_refusal_state_not_completed({ state }),
				m.import_refusal_state_not_completed_no_value
			);
		case 'footer-ignored':
			return m.import_refusal_footer_ignored();
		case 'debit-credit-both':
			return m.import_refusal_debit_credit_both();
		case 'debit-credit-empty':
			return m.import_refusal_debit_credit_empty();
		case 'category-too-long':
			return m.import_refusal_category_too_long();
		case 'control-character':
			return m.import_refusal_control_character();
		case 'split-column-unreadable':
			return m.import_refusal_split_column_unreadable();
		case 'split-out-of-bounds':
			return m.import_refusal_split_out_of_bounds();
		case 'split-inconsistent':
			return m.import_refusal_split_inconsistent();
		case 'split-incomplete':
			return m.import_refusal_split_incomplete();
		case 'split-too-many-lines':
			return m.import_refusal_split_too_many_lines();
		case 'split-duplicate-positions':
			return m.import_refusal_split_duplicate_positions();
		case 'split-parent-category-inconsistent':
			return m.import_refusal_split_parent_category_inconsistent();
		case 'split-reserved-category-on-part':
			return m.import_refusal_split_reserved_category_on_part();
		case 'split-sign-opposite':
			return m.import_refusal_split_sign_opposite();
		case 'split-sum-mismatch':
			return m.import_refusal_split_sum_mismatch();
		case 'transaction-invalid':
			return m.import_refusal_transaction_invalid({
				violations: fact.violations.map(violationLabel).join(', ')
			});
	}
}

/**
 * The headline of a parse that kept no row (#1263, #1424): the one reason every row shares, said
 * up front, else the general sentence. `everyRow` is `emptyParseFacts`'s.
 */
export function emptyParseHeadline(everyRow: CsvRefusalFact | null): string {
	return everyRow
		? m.import_error_every_row_refused({ reason: refusalLabel(everyRow) })
		: m.import_error_no_valid_transactions();
}

/**
 * The field a refused row names, for the reader (#1424, #1512): a parser role key (`currency`)
 * reads as that role's label, in the reader's language; any other value is the file's own header
 * and is printed as written.
 */
export function fieldLabel(field: string): string {
	return (DESIGNATION_ROLES as readonly string[]).includes(field)
		? roleLabel(field as DesignationRole)
		: field;
}
