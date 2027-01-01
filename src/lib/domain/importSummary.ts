import type { Denomination } from './money';
import type { AmountSign } from './amountSign';
import type { CsvRefusalFact, CsvRefusalScope } from '$lib/server/import/refusals';
import type { DateOrder } from '$lib/domain/dateReading';

/**
 * What the import summary states about how the dates were read. ONE fact with two kinds, so the
 * summary can never draw both lines (the controller's ruling on #619: the overruled line REPLACES
 * the answered one).
 *
 * - `answered`: the file left the order open and the user's answer settled it (plate 7l). Names
 *   the column the question was about.
 * - `overruled`: the user's answer disagreed with a cell that PROVES the other order, so the file
 *   won (#619). Names that cell, bounded, so the user can check the claim against their file.
 */
export type DateOrderDisclosure =
	| { kind: 'answered'; header: string; order: DateOrder }
	| { kind: 'overruled'; order: DateOrder; proof: string };

/**
 * The shape of an import summary, named once so both routes that produce one produce the same.
 *
 * Type-only import from `$lib/server`, as `$lib/i18n/refusalLabel.ts` already does: a refusal fact
 * is a domain vocabulary that happens to be declared beside the parsers, and types are erased, so
 * nothing server-side reaches the bundle.
 *
 * ## Why this is a named type rather than two inferred ones
 *
 * `/import` and `/import/columns` both build this payload and one panel draws it. While the shape
 * was inferred separately at each site, the two drifted by exactly the field that mattered: the
 * designation route returned the COUNT of rejected rows and not the rows, so the one import path
 * where the user had just chosen the columns by hand was the only one that could not say which
 * rows those choices rejected. A shared name makes that drift a type error. See #338.
 */
export interface ImportInvalidRowDetail {
	/**
	 * Identity for the render's keyed each block, and nothing else.
	 *
	 * It used to be the line number, which worked only because header level complaints were
	 * given an invented `index + 1` (#291). Removing that invention without changing the key
	 * would give every header complaint the same key, which is a runtime crash rather than a
	 * type error, because the dependency lives in markup. A position in this list is stable:
	 * it is never reordered or filtered on the client.
	 */
	key: number;
	scope: CsvRefusalScope;
	fact: CsvRefusalFact;
	/** Absent when the refusal names no field. Never defaulted: the scope carries what the old `?? 'ligne'` fallback used to imply. */
	field?: string;
	profile: string;
	preview: string;
}

export interface ImportSummaryResult {
	fileName: string;
	profile: string;
	totalRows: number;
	importedRows: number;
	/** ROWS refused, one per row. Never a complaint about the header, which is not a row. */
	invalidRows: number;
	/**
	 * Complaints about the file or its header, stated in words above the counters rather than
	 * drawn as a fifth number: three missing roles is three things wrong with one line, and that
	 * line is not among the rows read.
	 */
	fileLevelRefusals: number;
	duplicateRows: number;
	/**
	 * Rows the user's own categorization rules rewrote immediately after the import, which is a
	 * thing the application did to their money that nothing on the file asked for.
	 *
	 * Zero is the ordinary case and renders nothing. It is deliberately not folded into
	 * `importedRows`: those rows WERE imported, and this says what happened to them next.
	 */
	autoCategorizedRows: number;
	/**
	 * Rows not imported because the same row is already stored with the other direction (#1207
	 * C2c-S1): a statement imported before the sign question, now answered. Also counted in
	 * `duplicateRows`. `mirrorStoredAs` is how they are stored, present only when the count is not
	 * zero; one import's answer is file-wide, so every mirror shares it.
	 */
	mirrorRows: number;
	mirrorStoredAs?: AmountSign;
	/** #1870: the deletions that kept rows out, for « Bring back ». Also counted in `duplicateRows`. */
	leftOutIds?: string[];
	totalDebitCents: number;
	totalCreditCents: number;
	/**
	 * The destination account's denomination, which both totals are in (#1454). Absent on a result
	 * where nothing was written (both totals are 0); the panel then formats in the default.
	 */
	denomination?: Denomination;
	period: { from: string | null; to: string | null };
	batchId: string;
	/** The rejected rows themselves, capped; `hiddenInvalidRowsCount` carries the remainder. */
	invalidRowDetails: ImportInvalidRowDetail[];
	hiddenInvalidRowsCount: number;
	/** #1509: lines kept for an account in another currency, per currency; not in `invalidRows`. */
	otherCurrencyRows?: { currency: string; rows: number }[];
	/**
	 * The account these rows landed in, as a person reads it, or null when it could not be named.
	 *
	 * Not the same field the destination control used to produce, and the difference is the whole
	 * point of #372: that one asked which patrimoine line a bucket feeds, on a screen about a file.
	 * This one answers the question the screen actually asks, « where did my rows go », with the
	 * account the user chose two steps earlier.
	 *
	 * Null is a real state rather than a placeholder: a rendering rule that cannot name the account
	 * says nothing instead of naming the wrong one.
	 */
	accountName: string | null;
	/**
	 * REMOVED, #485, and the reason is decided rather than a side effect of the fix.
	 *
	 * This carried « the file named several accounts and the rows all landed in one » so a
	 * successful import could at least say so after the fact. #485's fix moved the question BEFORE
	 * the write: a file `discriminant.ts` calls `contradictory` now refuses outright and never
	 * reaches this object at all. A file it calls `ambiguous` only reaches a SUCCESSFUL import
	 * after the user has just answered `not-account` about every unproven column (#1255) — and re-running
	 * `findDiscriminantColumn` here would still report `ambiguous`, unchanged, because the raw
	 * grammar over the file's cells has not moved. Showing this notice in that surviving case would
	 * not inform the user of anything new: it would CONTRADICT the answer they gave thirty seconds
	 * earlier. There is no remaining state on a successful import for this field to describe
	 * honestly, so it is deleted rather than left reporting `false` forever.
	 */
	/**
	 * THIS IMPORT stored a column correspondance that later files of the same shape will reuse.
	 *
	 * Here because the sentence saying so MOVED OFF the designation screen. It used to sit in that
	 * screen's body beside its opt-out link, where it cost 38 px in the one state that has the least
	 * room, and the Date row's reading line needed 18 of them. The opt-out link stayed behind: the
	 * consent must be in reach BEFORE the write, and this surface is after it.
	 *
	 * So the split is deliberate and the two halves say different things. The link is the choice,
	 * offered while it can still be made. This is the disclosure, and it is past tense in substance:
	 * it reports what the import did.
	 *
	 * A BOOLEAN AND NOT AN ASSUMPTION. A user who opted out must not be told their correspondance
	 * will be reused, which would be a false claim on the screen that reports what happened. One
	 * production writer memorises (`import/columns`'s action, the only `saveColumnMapping` call site
	 * outside the db-smoke), and it is false everywhere else, including the automatic path, which
	 * USES a correspondance and never creates one.
	 */
	rememberedMapping: boolean;
	/**
	 * What the summary states about the date reading, plate 7l. Null unless an answer was APPLIED
	 * or OVERRULED: `CsvImportSummary.dateOrderDisclosure`'s docstring holds the one rule, and this
	 * is the same fact carried across the server/client boundary.
	 *
	 * Null and not absent, unlike its server-side source: this interface is a wire shape rather
	 * than an internal one, and `satisfies` catches an omitted field but not a forgotten optional
	 * one left implicitly undefined.
	 */
	dateOrderDisclosure: DateOrderDisclosure | null;
	/**
	 * #1294: the member's kept sign answer DECIDED every row of this import, and the correspondance
	 * that holds it, for the link that reopens it. Null unless the parse applied the kept answer: the
	 * designation door always sets null (the member answered on screen, or the file's signs decided).
	 * Required rather than optional, so a summary builder cannot forget it.
	 */
	keptAmountSign: { sign: AmountSign; mappingId: string } | null;
}
