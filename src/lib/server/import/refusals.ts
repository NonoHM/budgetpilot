import type { TransactionValidationCode } from '$lib/domain/transaction';
import type { MappingRole } from '$lib/domain/mappingRoles';

/**
 * Where a refusal applies. A header level complaint has nowhere to put a line number,
 * which is how #291 is made unrepresentable rather than corrected: the invented
 * `index + 1` that used to be presented as a file line cannot be written back.
 */
export type CsvRefusalScope = { kind: 'file' } | { kind: 'header' } | { kind: 'row'; line: number };

/**
 * A refusal as a structured fact. A parser produces one of these and never a sentence:
 * the UI is the only place language exists.
 *
 * There is deliberately no free text member. That absence IS the enforcement, and a
 * grep based gate over the profiles was considered and refused: a scan for French
 * literals matches legitimate strings on a clean tree, and a gate that is wrong on a
 * clean tree gets deleted by the first person who meets it, taking the working half
 * with it. Adding a `{ message: string }` member here is a visible type change.
 *
 * Where each carried value reaches the reader, in the sentence or in another element of the
 * screen, or why it does not, is classified once per code AND per field in
 * `refusalLabel.spec.ts`'s `FIELD_DISPLAY`, which fails to compile on an unclassified code or
 * field (#692). Do not delete a payload the sentence does not render as dead: that table names
 * the element that does, or the reason nothing does.
 *
 * A role is NOT a column, and the two placeholders are named apart for that reason. `{column}`
 * carries bytes lifted from the user's file and is shown as written; `{role}` carries one of our
 * four role codes and is translated through `roleLabel` before it reaches a sentence, which is the
 * same function the designation screen has always used for the same four words.
 */
export type CsvRefusalFact =
	// file level, always { kind: 'file' } scope except header-not-recognized, which is
	// { kind: 'header' }: none of the four has a line to point at.
	| { code: 'file-too-large'; bytes: number }
	| { code: 'file-empty' }
	| { code: 'too-many-rows'; max: number }
	| { code: 'too-many-columns'; max: number }
	| { code: 'header-not-recognized'; profile: string }
	// The date column proves BOTH readings, so no single reading fits the file. Carries one cell
	// for each, in file order, and BOTH are rendered: neither cell is wrong on its own, it is the
	// pair that cannot both be right, so naming one sends the user to a row that is not the
	// problem. Same reasoning as `duplicate-column` and `amount-split-across-columns`, which is
	// why it follows their shape rather than inventing a third. See `dateOrder.ts` and #433.
	| { code: 'mixed-date-order'; dayFirst: string; monthFirst: string }
	// The column left the question genuinely open: no cell proves either reading. `column` is the
	// index into the header row, threaded to the route so it can build the offer without
	// re-deriving which column the profile declared; `sample` is one ambiguous cell, through
	// `refusalCellValue` exactly as `mixed-date-order`'s pair. Emitted on every door, `mapped`
	// included: no caller can claim the screen already asked (#1200). See `dateOrder.ts` and #433.
	| { code: 'ambiguous-date-order'; column: number; sample: string }
	// No amount carries a sign, so the file does not say which rows are money out (#1207 C2c-S1,
	// decision record #1206 kind 2). Same shape and same every-door rule as `ambiguous-date-order`:
	// `column` the amount column's index, `sample` one amount cell through `refusalCellValue`.
	| { code: 'ambiguous-amount-sign'; column: number; sample: string }
	// The discriminant column PROVES two accounts: a verified IBAN pair (mod-97) that differs per
	// row, or a column the user has just confirmed names accounts after `ambiguous-account-column`
	// asked. Refused outright, before any row is written: see `discriminant.ts`'s `kind: 'contradictory'`
	// and #485. `column` is the index the file offered as evidence, carried for the sentence.
	| { code: 'multi-account-file'; column: number }
	// The discriminant column EXHIBITS ambiguity and proves nothing: a bare digit run that varies
	// per row is exactly as consistent with a reference number or a running balance as with a
	// second account. Never emitted once an answer has resolved it either way for this file: see
	// `discriminant.ts`'s `kind: 'ambiguous'` and #485.
	| { code: 'ambiguous-account-column'; column: number; sample: string }
	// structural
	| { code: 'unknown-column'; column: string }
	// Every spelling the FILE uses for the folded name, joined, in file order. One name would be
	// the wrong half of the answer: the fold is what creates the duplicate, so a file carrying
	// `Libellé` and `libelle` is refused precisely because two headers the user can see are
	// different are the same to us, and naming one sends them to a header that is not the problem.
	| { code: 'duplicate-column'; column: string }
	// A ROLE of ours, not a column of theirs, which is why it is typed as one. It used to be
	// `column: string` carrying `date`, `label` or `amount`, and it rendered through a placeholder
	// named `{column}` that means a file header on the two facts either side of it. Same name, two
	// meanings, and a French screen reading « Colonne requise absente: date ».
	| { code: 'missing-required-column'; role: MappingRole }
	| { code: 'bad-column-count'; expected: number; actual: number }
	// Two distinct headers claiming the same required role. Carries BOTH, because naming
	// only one would tell the user to look at half the problem. See columnAliases.ts for why
	// this refuses rather than picking.
	| { code: 'ambiguous-column-mapping'; role: MappingRole; columns: string }
	// The amount column holds magnitudes and a sibling column holds the direction, so every
	// row would import as income. Carries the offending column so the user can look at it: a
	// refusal saying "your amounts have no sign" leaves them nowhere to go.
	| { code: 'amount-sign-in-separate-column'; column: string }
	// The amounts are signed and a sibling column also holds the direction, and on some row the
	// two disagree, so either reading stores rows reversed (#1323). Names the column, as above.
	| { code: 'amount-sign-against-indicator'; column: string }
	/** The file splits its money across two columns; `columns` names both, in file order. See #343. */
	| { code: 'amount-split-across-columns'; columns: string }
	// A remembered column mapping no longer fits the file in front of it: the plate's states 3b
	// and 3c reaching the parser. Carries the ROLES rather than a count, because "your mapping no
	// longer fits" leaves the user nowhere to go and "the label column is gone" does not.
	// The roles themselves, never a joined string. A server side `join(', ')` decides a separator
	// and a language before the catalogue is reached, so the list could not be translated and the
	// role codes travelled into the sentence intact.
	| { code: 'mapping-columns-missing'; roles: MappingRole[] }
	// A stored mapping that fails the validator, or is absent where one was required. Unreachable
	// through the route, which checks both first, and kept because a mapping is a stored record
	// that outlives the code that wrote it: a restore from before the validator, or a row edited
	// in the database. `reason` carries the validator's own code and is deliberately NOT rendered,
	// following the convention this file already documents for unrendered payloads: the user
	// cannot act on `roles-share-a-column`, and a future screen can.
	| { code: 'mapping-invalid'; reason: string }
	// row level
	// `value` IS rendered, unlike the unrendered payloads this file documents above. It is the
	// cell the parser could not read, and it is in the sentence because the expected form alone
	// does not tell someone looking at `01.06.2026` which of their columns the app was reading.
	| { code: 'invalid-date'; column: string; value: string }
	// #758. The cell IS a date, and its year is outside `STORABLE_YEARS`: an engine would store it
	// wrong (MariaDB reads year 0000 back as 2000) or refuse the whole import (PostgreSQL, `22008`).
	// `column` is the column the date was READ from, and `value` the cell as written, both rendered
	// for the reason `invalid-date` gives. Produced by `readRowDate` and nowhere else.
	| { code: 'date-out-of-range'; column: string; value: string }
	// #1565. The cell is a storable date, further ahead than `MAX_YEARS_AHEAD` allows a transaction.
	// Same producer and same two payloads as the line above.
	| { code: 'date-too-far-ahead'; column: string; value: string }
	| { code: 'invalid-amount'; column: string }
	| { code: 'ambiguous-decimal-separator' }
	| { code: 'zero-amount'; column: string }
	// #1319. A cell whose sign says the opposite direction of the column it sits in (a negative
	// Banque Populaire `Credit`). Refused rather than read either way: the two sources contradict.
	// `column` is shown by the rows table's field cell, like `invalid-amount`.
	| { code: 'amount-sign-against-column'; column: string }
	| { code: 'invalid-total-amount'; column: string }
	| { code: 'type-amount-mismatch' }
	| { code: 'invalid-nature'; value: string }
	| { code: 'invalid-fee' }
	| { code: 'invalid-balance' }
	| { code: 'unsupported-currency'; currency: string }
	// #600. The file DECLARES a currency and the account chosen for it holds another. File scoped:
	// decided once, against the destination, before any row is written, by `declaredCurrencyRefusal`
	// and nowhere else. BOTH values are rendered, because the sentence has to tell the user which
	// account to choose instead. `declared` is lifted from the file and goes through
	// `refusalCellValue`; `destination` is the stored `Account.currency`.
	| { code: 'declared-currency-mismatch'; declared: string; destination: string }
	// #1454. A row in an importable currency other than the destination account's, in a file that
	// declares the account's currency too. Row scoped: the rows in the account's currency import,
	// this one is listed with the way to add it (the same file into an account in `currency`).
	// `currency` is a code off the closed table, rendered.
	| { code: 'other-currency'; currency: string }
	| { code: 'state-not-completed'; state: string }
	| { code: 'footer-ignored' }
	| { code: 'debit-credit-both' }
	| { code: 'debit-credit-empty' }
	| { code: 'category-too-long' }
	// #652: a control character (Cc minus the five whitespace already handled) in the field a
	// profile reads its label from, before `sanitizeImportedText` strips it. Named after the
	// class rather than the one instance measured (U+0000), since `hasStrandedControlCharacter`
	// tests the whole class. No payload, matching `category-too-long`'s shape: the offending
	// field is named through `CsvRefusal.field`, not through the fact, and the sentence is the
	// same regardless of which field or which character.
	| { code: 'control-character' }
	// repartition, maison v2 only
	| { code: 'split-column-unreadable' }
	| { code: 'split-out-of-bounds' }
	| { code: 'split-inconsistent' }
	| { code: 'split-incomplete' }
	| { code: 'split-too-many-lines' }
	| { code: 'split-duplicate-positions' }
	| { code: 'split-parent-category-inconsistent' }
	| { code: 'split-reserved-category-on-part' }
	| { code: 'split-sign-opposite' }
	| { code: 'split-sum-mismatch' }
	// The domain's own verdict, carried as codes rather than as the sentences
	// `validateTransaction` used to return. Rendered by the catalogue's
	// `import_refusal_transaction_invalid` key, whose `{violations}` placeholder is filled
	// with the joined per-code labels, in the same source order `validateTransaction` pushed
	// them, with no prefix: today the user sees exactly `validation.errors.join(', ')`.
	| { code: 'transaction-invalid'; violations: TransactionValidationCode[] };

export type CsvRefusalCode = CsvRefusalFact['code'];

export interface CsvRefusal {
	scope: CsvRefusalScope;
	fact: CsvRefusalFact;
	/**
	 * Which form field to highlight. Unchanged meaning: it names a field, and never
	 * carries data lifted from the file. Column names and cell values live in the fact,
	 * which is the half the catalogue renders.
	 */
	field?: string;
}

export const CSV_REFUSAL_CODES = [
	'file-too-large',
	'file-empty',
	'too-many-rows',
	'too-many-columns',
	'header-not-recognized',
	'mixed-date-order',
	'ambiguous-date-order',
	'ambiguous-amount-sign',
	'multi-account-file',
	'ambiguous-account-column',
	'unknown-column',
	'duplicate-column',
	'missing-required-column',
	'bad-column-count',
	'ambiguous-column-mapping',
	'amount-sign-in-separate-column',
	'amount-sign-against-indicator',
	'amount-split-across-columns',
	'invalid-date',
	'date-out-of-range',
	'date-too-far-ahead',
	'invalid-amount',
	'ambiguous-decimal-separator',
	'zero-amount',
	'amount-sign-against-column',
	'invalid-total-amount',
	'type-amount-mismatch',
	'invalid-nature',
	'invalid-fee',
	'invalid-balance',
	'unsupported-currency',
	'declared-currency-mismatch',
	'other-currency',
	'state-not-completed',
	'footer-ignored',
	'debit-credit-both',
	'debit-credit-empty',
	'category-too-long',
	'control-character',
	'split-column-unreadable',
	'split-out-of-bounds',
	'split-inconsistent',
	'split-incomplete',
	'split-too-many-lines',
	'split-duplicate-positions',
	'split-parent-category-inconsistent',
	'split-reserved-category-on-part',
	'split-sign-opposite',
	'split-sum-mismatch',
	'mapping-columns-missing',
	'mapping-invalid',
	'transaction-invalid'
] as const satisfies readonly CsvRefusalCode[];

// Exhaustive in the other direction too: a code in the union but absent from the array
// makes this line fail to compile, so the runtime list cannot silently fall behind.
type MissingFromArray = Exclude<CsvRefusalCode, (typeof CSV_REFUSAL_CODES)[number]>;
const _everyCodeIsListed: MissingFromArray extends never ? true : never = true;
void _everyCodeIsListed;

/**
 * What naming the columns can do about a refusal, which is the whole of « can a designation help
 * this file? » (#351, #628).
 *
 * - `repairable`: a different choice of columns can change the outcome. The file matched nothing,
 *   a role is missing, or the values of the column read as that role failed, which is what a
 *   wrong column produces.
 * - `unrepairable`: a fact about something no column choice changes: the money's shape (sign in a
 *   sibling column, split across two), its currency, the date READING of a column already known,
 *   or which accounts the file covers. Each of those has its own answer on `/import`, or none.
 * - `dimensions`: unrepairable AND about the file's size or emptiness. Decided before any profile
 *   reads a column (`fileDimensionRefusal` in `csv.ts`), so it is the one class the correction
 *   door can consult without parsing through the correspondance the user has just disowned.
 */
export type DesignationReach = 'repairable' | 'unrepairable' | 'dimensions';

/**
 * EVERY CODE OF THE UNION, CLASSIFIED ONCE. A `Record` over the union, so a code added to
 * `CsvRefusalFact` does not compile until it is classified here, and `offerFacts.spec.ts` checks
 * the table against `CSV_REFUSAL_CODES` in both directions.
 *
 * This replaces two lists that disagreed (#628): a private cannot-repair set in `/import`'s action
 * that did not carry the two bound codes, and the bound list `refusedForBounds` read. They were one
 * rule with two members, and `dimensions` is the member they shared.
 */
export const DESIGNATION_REACH = {
	'file-too-large': 'dimensions',
	// No data row: the screen rests on the preview (handoff §6), and no column holds a transaction.
	'file-empty': 'dimensions',
	'too-many-rows': 'dimensions',
	'too-many-columns': 'dimensions',
	// The designation screen exists for this file.
	'header-not-recognized': 'repairable',
	// A different column may prove one reading (#622's cause A). The column contradicting itself
	// (cause B) carries the same code, so the class cannot tell the two apart; D2 names the column.
	'mixed-date-order': 'repairable',
	// Plate 7l: recognition covers mapping, not reading. The reading offer answers it.
	'ambiguous-date-order': 'unrepairable',
	// Answered on the designation screen's Amount row, the one question UI for it (#1207 C2c-S1).
	'ambiguous-amount-sign': 'repairable',
	'multi-account-file': 'unrepairable',
	// Its own question on `/import`; naming columns does not answer it.
	'ambiguous-account-column': 'unrepairable',
	'unknown-column': 'repairable',
	'duplicate-column': 'repairable',
	'missing-required-column': 'repairable',
	'bad-column-count': 'repairable',
	'ambiguous-column-mapping': 'repairable',
	// The four closed roles cannot express either shape (#320, #343).
	'amount-sign-in-separate-column': 'unrepairable',
	// Naming columns cannot pick which of the file's two answers is true (#1323).
	'amount-sign-against-indicator': 'unrepairable',
	'amount-split-across-columns': 'unrepairable',
	'invalid-date': 'repairable',
	// #758. The column read IS a date column: the cell parsed as a calendar date, and only its year
	// is refused. A file can carry several date columns (a value date beside an operation date), so
	// designating another one COULD import these rows, but under that other column's dates: a
	// different date, not a repair of this one, and the substitution `readRowDate` refuses to make
	// silently. So no offer; the sentence names the cell. Revisit if a real statement needs it.
	'date-out-of-range': 'unrepairable',
	// #1565, for the same reason.
	'date-too-far-ahead': 'unrepairable',
	'invalid-amount': 'repairable',
	// #1500: the file's own cells cannot say whether « 1,250 » is decimals or thousands.
	'ambiguous-decimal-separator': 'unrepairable',
	'zero-amount': 'repairable',
	// The money's direction, which no choice of columns changes (#1319).
	'amount-sign-against-column': 'unrepairable',
	'invalid-total-amount': 'repairable',
	'type-amount-mismatch': 'repairable',
	'invalid-nature': 'repairable',
	'invalid-fee': 'repairable',
	'invalid-balance': 'repairable',
	// A fact about the money, not about which column carries it.
	'unsupported-currency': 'unrepairable',
	// Repaired by choosing another account, on the screen the user is already on.
	'declared-currency-mismatch': 'unrepairable',
	// Repaired by importing the same file into an account in that currency (#1454).
	'other-currency': 'unrepairable',
	'state-not-completed': 'repairable',
	'footer-ignored': 'repairable',
	'debit-credit-both': 'repairable',
	'debit-credit-empty': 'repairable',
	'category-too-long': 'repairable',
	'control-character': 'repairable',
	'split-column-unreadable': 'repairable',
	'split-out-of-bounds': 'repairable',
	'split-inconsistent': 'repairable',
	'split-incomplete': 'repairable',
	'split-too-many-lines': 'repairable',
	'split-duplicate-positions': 'repairable',
	'split-parent-category-inconsistent': 'repairable',
	'split-reserved-category-on-part': 'repairable',
	'split-sign-opposite': 'repairable',
	'split-sum-mismatch': 'repairable',
	'mapping-columns-missing': 'repairable',
	'mapping-invalid': 'repairable',
	'transaction-invalid': 'repairable'
} as const satisfies Record<CsvRefusalCode, DesignationReach>;

export function designationReach(code: CsvRefusalCode): DesignationReach {
	return DESIGNATION_REACH[code];
}

/**
 * Whether this parse produced nothing because of the file's dimensions, as opposed to its
 * contents: `DESIGNATION_REACH`'s `dimensions` member, read rather than restated.
 *
 * It exists so the split-amount detector does not run on a file the parser already refused on its
 * dimensions. That detector turns "no valid transactions" into a refusal naming the two money
 * columns (#343), which is worth doing for an unreadable file and pointless for an oversized one:
 * the outcome is a refusal either way, and the oversized file is exactly where the work is
 * expensive. MEASURED 2026-09-11: 15,123 ms on a 206,000 byte upload whose row cap had already
 * fired in 7.9 ms.
 *
 * Takes the shape structurally rather than importing `CsvImportResult`, because `types.ts` already
 * imports this module and the reverse would be a cycle.
 *
 * ONE PRODUCTION CALLER TODAY, and that is a deliberate departure from "no abstraction for a single
 * caller": what is centralised is not a helper but the TABLE above, and a predicate the route
 * inlines is a list the route owns. The rule belongs with the catalogue it reads.
 */
export function refusedForBounds(result: { invalidRows: CsvRefusal[] }): boolean {
	return result.invalidRows.some((refusal) => designationReach(refusal.fact.code) === 'dimensions');
}
