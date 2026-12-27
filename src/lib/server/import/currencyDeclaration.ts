import { denominationOf } from '$lib/domain/currencies';
import { CURRENCY_COLUMNS } from '$lib/domain/currencyColumns';
import { sanitizeImportedText } from './utils/safety';

export { CURRENCY_COLUMNS };

/**
 * THE CLOSED ALLOW LIST for a currency a statement may declare and still import, as the PAIR an
 * account stores, or null (#1454, replacing EUR alone).
 *
 * On the repository's ISO 4217 table (`denominationOf`, a written table, so the answer is stable
 * across Node releases), at that table's exponent: a row declaring it is read at that exponent
 * (#1500), so 1200 JPY is 1200 at 0 and 1.234 KWD is 1234 at 3.
 *
 * Also the allow list for an account created from a statement (#741): the code arrives from the
 * browser, which read it off the refusal, so it is a claim, validated here and never stored as
 * posted. Exact spelling: `usd` is not a code this door stores.
 */
export function importableDenomination(
	code: string
): { currency: string; exponent: number } | null {
	return denominationOf(code);
}

/** The account currency a statement may create (#741): the same list a file may declare. */
export const accountDenominationFor = importableDenomination;

/**
 * The ISO 4217 codes this runtime knows, which is what separates `(EUR)` from `(TTC)`.
 *
 * NOT `isValidCurrencyCode` (`domain/money.ts`), which checks ISO 4217's GRAMMAR only and says so:
 * `TTC` has three uppercase letters and would pass, and an amount column « Montant (TTC) », a French
 * statement's tax-inclusive amount, would then be read as declaring a currency called TTC and every
 * row refused. Whether a code EXISTS needs a list, and the runtime's is the one list available
 * without writing a second copy of the standard into this repository.
 *
 * A runtime table, so its answer can move with the ICU data a Node release ships. That is
 * acceptable HERE because nothing it answers is stored: it decides whether a header declares a
 * currency, which only refuses or admits a file, and `declaredCurrency.spec.ts` pins the codes the
 * import depends on so a change is noticed rather than absorbed.
 */
const KNOWN_CURRENCY_CODES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));

/** Whether a code is one ISO 4217 names, as this runtime knows it. */
export function isKnownCurrencyCode(code: string): boolean {
	return KNOWN_CURRENCY_CODES.has(code);
}

/**
 * THE ONE RULE for a currency named in the amount header (#600, contradiction passes F1 and F1).
 *
 * An amount header whose text ENDS with a parenthesised ISO 4217 code declares that currency for
 * every row under it: N26's `Amount (EUR)`, and its legacy `Montant (EUR)` and `Betrag (EUR)`. A
 * rule and not a list of spellings, because on the designated path ANY header can be the amount: the
 * first fix listed `amount (eur)` alone, and the second contradiction pass measured the French and
 * German headers storing USD. A parenthesis that is not a code (`(TTC)`) declares nothing.
 *
 * Returns the code whether or not the import accepts it: a header declaring JPY is that file's
 * declaration, and the row loop refuses it as `unsupported-currency`, as a `currency` column
 * reading JPY is.
 */
export function amountHeaderCurrency(amountHeader: string): string | undefined {
	const match = /\(\s*([A-Za-z]{3})\s*\)\s*$/.exec(amountHeader);
	if (!match) return undefined;
	const code = match[1].toUpperCase();
	return isKnownCurrencyCode(code) ? code : undefined;
}

/**
 * The amount column's own declaration (#1601), read off its cells ABOVE the data: line 1, and the
 * header line below it when line 1 is a title. The one nearest to the data is the column's header. A
 * cell among the data (« -45.00 (USD) », « Total (all) ») speaks for its row only.
 */
export function amountColumnCurrency(cellsAboveTheData: readonly string[]): string | undefined {
	return cellsAboveTheData.map(amountHeaderCurrency).findLast((code) => code !== undefined);
}

/**
 * EVERY declaring column this file carries, in `CURRENCY_COLUMNS` order.
 *
 * All of them rather than the first one found, which is what both profiles did before the
 * contradiction pass on #600 (F3): a file carrying `currency` blank and `devise` reading EUR had
 * only the blank column read, and filed into a USD account stored USD.
 */
/** Whether a folded header is one the import reads as a currency by its name. */
export function isCurrencyColumnName(folded: string): boolean {
	return (CURRENCY_COLUMNS as readonly string[]).includes(folded);
}

export function currencyColumnsIn(foldedHeaders: readonly string[]): string[] {
	return CURRENCY_COLUMNS.filter((name) => foldedHeaders.includes(name));
}

/**
 * WHICH CURRENCY A FILE DECLARES, read off every row (#600).
 *
 * A file-level decision in AGENTS.md's sense: the currency a statement is in is a property of the
 * FILE, so it is decided by looking at every value it ranges over, never only at the rows that
 * went on to become transactions. The contradiction pass on #600 measured the difference (F2): a
 * file whose one declaring row was refused for its date filed its other row under a USD account's
 * currency, while the same file with a valid date was refused.
 *
 * What counts as a declaration is a cell naming an IMPORTABLE currency (`importableDenomination`).
 * A cell naming anything else is refused on its own row (`unsupported-currency`), with its own
 * sentence, and is left out here. A blank cell declares nothing, which is the file-evidence rule's
 * « exhibits nothing ».
 *
 * Returns the distinct codes, in the order first met. More than one is a mixed file: the routes
 * then keep the rows in the destination account's currency and list the others (#1454).
 */
export function acceptedDeclarations(cells: Iterable<string>): string[] {
	const found = new Set<string>();
	for (const cell of cells) {
		const code = currencyOfCell(cell);
		if (code && importableDenomination(code)) found.add(code);
	}
	return [...found];
}

/**
 * Invisible characters a spreadsheet leaves around a code: zero-width space, non-joiner, joiner,
 * word joiner, byte-order mark, no-break space, narrow no-break space, figure space. Stripped
 * before comparing, so `EUR` followed by a zero-width space is the code it looks like.
 */
const INVISIBLE_AROUND_A_CODE = /[\u200b-\u200d\u2060\ufeff\u00a0\u202f\u2007]/g;

/**
 * The file's own words for the euro, a CLOSED allow list, case-folded (#600, second contradiction
 * pass F4). DECIDED IN THE PR, and reversible: `€` and `Euro` in a currency cell are the file saying
 * euro, and refusing them per row while the file's blank rows took a USD account's currency filed
 * euros as dollars. Anything not on this list and not a code is still refused on its row.
 */
const WORDS_FOR_THE_EURO: ReadonlySet<string> = new Set(['€', 'euro']);

/**
 * THE ONE READING of a currency cell, for every profile that reads one (`generic`, `mapped`,
 * `revolut`): null when the cell is blank (it declares nothing), `EUR` for the file's words for the
 * euro, and otherwise the cell's text upper-cased, which the caller compares with the currency it
 * accepts and refuses on its row when they differ.
 */
export function currencyOfCell(cell: string): string | null {
	const text = sanitizeImportedText(cell).replace(INVISIBLE_AROUND_A_CODE, '').trim();
	if (!text) return null;
	return WORDS_FOR_THE_EURO.has(text.toLowerCase()) ? 'EUR' : text.toUpperCase();
}

/**
 * Whether a cell, as written, is a currency: an ISO 4217 code IN CAPITALS that this runtime knows,
 * or one of the file's words for the euro (#1213).
 *
 * Capitals, unlike `currencyOfCell`, which upper-cases because it reads a column already declared a
 * currency. Detection reads a column nobody declared, and a column of ordinary words that happen to
 * spell codes (`all`, `top`, `try`) is not a currency column (#1213 note pass, P4a).
 */
export function isCurrencyCodeCell(cell: string): boolean {
	const text = sanitizeImportedText(cell).replace(INVISIBLE_AROUND_A_CODE, '').trim();
	if (WORDS_FOR_THE_EURO.has(text.toLowerCase())) return true;
	return /^[A-Z]{3}$/.test(text) && isKnownCurrencyCode(text);
}
