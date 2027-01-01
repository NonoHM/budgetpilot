// Relative and `.ts`-suffixed, like `dedupeBackfill.ts` next door: the boot-time recompute that
// consumes this module is also importable by plain Node (no Vite, no `$lib` alias) so a backfill
// can be run and inspected outside the app. The `ImportedTransaction` import is `import type`, so
// it is erased and never resolved at run time.
import { normalizeForMatch } from '../../domain/normalize.ts';
import type { ImportedTransaction } from './types';
import { BANK_FEE_KEY, isBankFeeLabel } from './bankFeeLabel.ts';
import { computeDedupeKeyHash } from './dedupeKey.ts';
import { DEDUPE_KEY_PREFIX } from './dedupeKeyVersion.ts';

/** The marker as a FIELD, since the prefix constant carries its trailing separator. */
const DEDUPE_KEY_MARKER = DEDUPE_KEY_PREFIX.slice(0, -1);

/**
 * Rebuilding a transaction's deduplication key from the row itself.
 *
 * ## Why this exists, and why it is a module rather than a script
 *
 * Three callers need the same answer: the boot-time recompute that carries existing rows to a new
 * key version, the backup restore (a key written by another instance names an account that does
 * not exist here, so copying it verbatim leaves rows that deduplicate against nothing), and the
 * re-bucketing that #372 performs, which moves rows to a different `Account` and therefore changes
 * a key field. **The third caller has to be known while this is being written**: known in advance
 * it is one module with an entry point, discovered afterwards it is a script inside a migration
 * that a later chantier rewrites, and the rewrite is where two copies of the folding rule stop
 * agreeing.
 *
 * ## The one thing that made this possible, and it was not free
 *
 * The record said a backfill was impossible (`utils/safety.ts`, of the v1 to v2 change). It was
 * impossible FROM THE OLD KEY, whose embedded filename could not be separated out again. Nobody
 * asked whether the ROW was sufficient. It is, with one correction the design note did not carry:
 * the ordinal is not derived from a column, so the row is sufficient only once the ordinal is
 * assigned over the rows that are STORED rather than over the rows a parser reached.
 * MEASURED (`occurrenceGap.db-smoke.ts`): three identical rows whose middle one is refused after
 * its fingerprint is built store ordinals {0, 2}, and a dense recompute would renumber the
 * survivor. That is why key construction moved to the write path.
 *
 * ## What the ordinal buys, and what it costs
 *
 * Carried here from `occurrence.ts`, which this module replaced. The dead scenario went with the
 * file; the invariant did not, because the reason a design exists is the thing no reader can
 * recover from the code.
 *
 * Two genuinely distinct transactions can share a date, a label, an amount and a direction: two
 * coffees at the same price on the same day at the same merchant is ordinary, and so is a transport
 * fare taken twice. Without something to tell them apart a key built from those four fields merges
 * them, and the second is dropped with nothing to report it. Measured on the five profiles before
 * the ordinal existed: a file carrying one row twice reported `validRows: 1, duplicateRows: 1` on
 * every profile that accepted it. **A silently dropped transaction is the worse failure direction**,
 * because a duplicate is visible on the screen and a missing row is not.
 *
 * **Scoped to the group rather than to the file**, which is what survives overlapping statements.
 * Import January, then January to February: each January group's membership is unchanged, so its
 * ordinals hold and those rows deduplicate against the first import. A file-wide ordinal would
 * shift every row after the first new one and the whole overlap would import again.
 *
 * **The cost, stated rather than discovered:** a bank that reorders rows within one day can shift an
 * ordinal and produce one duplicate. That is the VISIBLE direction, chosen deliberately over the
 * invisible one above.
 *
 * ## Why two shapes, permanently
 *
 * A provider that supplies a stable per-account reference gets a key built from it; everything
 * else gets a content fingerprint. This is not a transitional state. Nothing in camt.053 is both
 * mandatory and identifying: the `Refs` block is `[0..1]` and every child of it is `[0..1]`, and
 * the two fields that state a uniqueness scope state it against a "pre-agreed period" rather than
 * an account. So no identifier can be depended on everywhere, and the fallback is structural.
 *
 * ## The delimiter, stated because it was previously true by luck
 *
 * Fields are joined with `|`, and a LABEL MAY CONTAIN ONE: `sanitizeImportedText` collapses
 * whitespace and neutralises a leading formula character, and never touches a pipe, so `SARL A|B`
 * is an ordinary merchant name. The join is unambiguous anyway, because the fields AFTER the label
 * are delimiter-free by their own grammar (a magnitude is digits, a type is `income` or `expense`,
 * an ordinal is digits, an account scope is empty or an identifier), so the boundaries are
 * recoverable from the right and the label absorbs whatever is left. **Any field added after the
 * label must keep that property.** The old field-count assertion could not see this: it split on
 * the delimiter and counted, which measures whether the fixture contains one.
 */

/** Everything the key needs, all of it readable from a stored row plus its account. */
export interface KeyableRow {
	/** Any stable per-row handle. Keys come back on the returned map under this value. */
	id: string;
	/** `Transaction.source`. Decides the fold, and nothing else. */
	source: string;
	/** `Account.id` the row lives on. Not yet in the key; the version bump puts it there. */
	accountId: string;
	/** ISO `YYYY-MM-DD`, which is the stored `DateTime` truncated. */
	date: string;
	/** The label AS STORED. The fold is applied here, never by the caller. */
	label: string;
	/** Signed or not: the magnitude is taken and the direction lives in `type`. */
	amountCents: number;
	type: 'income' | 'expense' | null;
	/** Not yet in the key; the version bump puts it there. */
	currency: string;
	/** Not yet in the key; the version bump puts it there. */
	exponent: number;
	/** `Account.providerAccountId`, null on every CSV bucket. */
	providerAccountId: string | null;
	/** The provider's per-account entry reference, from `metadataJson.reference`. */
	entryReference: string | null;
	/**
	 * Whether this row is keyed at all. False for a manually entered transaction, whose
	 * `dedupeKey` is NULL and must stay NULL.
	 */
	keyed: boolean;
}

/**
 * The label as the row's own source folded it before keying, and the asymmetry is real.
 *
 * `enablebanking.ts` feeds `normalizeForMatch(label)` into its group while STORING the raw label;
 * the five CSV profiles and the mock connector pass one variable to both. So the recompute has to
 * branch on `source`, and a fixture drawn from CSV alone measures an identity: on this property it
 * cannot fail. Measured: `Supérette Générale` folds to `superette generale` on the connector and
 * `supérette générale` everywhere else.
 *
 * `normalizeForMatch` is CALLED rather than reproduced. Retyping an accent table here would make
 * this function assert its own copy.
 *
 * One label is the app's own and follows the member's language: a Revolut fee (#1659). It folds to
 * one spelling, or a statement imported in French then in English would store its fees twice.
 */
export function foldLabelForSource(source: string, label: string): string {
	const normalized = source === 'enablebanking' ? normalizeForMatch(label) : label;
	const folded = normalized.trim().toLowerCase().replace(/\s+/g, ' ');
	return source === 'revolut' && isBankFeeLabel(folded) ? BANK_FEE_KEY : folded;
}

/**
 * Makes a value safe to put between two delimiters, so the format is injective BY CONSTRUCTION.
 *
 * The previous key was unambiguous only by an argument: every field after the label happened to be
 * delimiter-free by its own grammar, so the boundaries were recoverable from the right. That
 * argument was never written down, it had to be re-derived to add a field, and it did NOT hold for
 * the provider branch, which joined two provider-supplied values with a delimiter both can contain.
 * Measured: `("a", "b:c")` and `("a:b", "c")` produced one key under the old shape, so two real
 * transactions became one and the loser was dropped silently.
 *
 * Encoding removes the argument. Any field can now carry anything, and a field added later cannot
 * quietly break the format.
 *
 * The escape itself is escaped FIRST, or a label containing the literal escape sequence and one
 * containing a real delimiter would encode to the same string. Lowercase hex, deliberately: the
 * label fold lowercases, and an uppercase escape would make that collision unreachable by accident
 * rather than by design, which is the kind of luck this function exists to stop relying on.
 *
 * ASVS 5.0.0 1.3.3, on sanitizing data passed to a context where a character changes the structure.
 */
function encodeKeyField(value: string): string {
	return value.replaceAll('%', '%25').replaceAll('|', '%7c');
}

/**
 * The group a row belongs to: everything its key carries except the ordinal.
 *
 * Returns null when the row is not keyed by content, which is a manual row (no fingerprint to
 * rebuild) or a row with no direction (nothing honest to put in the `type` field, so the key stays
 * NULL and the row is invisible to deduplication rather than wrongly matched).
 *
 * The ordinal is dense-numbered within THIS string, not within the four content fields alone. On
 * the bank path the counter is per provider fetch, so two accounts each holding one transaction
 * both numbered it 0, and numbering them 0 and 1 would not be a no-op.
 */
export function buildRowGroupKey(row: KeyableRow): string | null {
	return contentFieldsOf(row);
}

/**
 * The four fields every source guarantees, joined. Null when the row cannot be keyed by content.
 *
 * Split out from `buildRowGroupKey` so the group and the final key are composed from ONE
 * expression rather than the key being recovered by re-splitting the group. Re-splitting would
 * work (the scope is delimiter-free, so a parse from the right is exact) and it would put a
 * delimiter assumption in a second place, which is where two copies of a rule stop agreeing.
 */
function contentFieldsOf(row: KeyableRow): string | null {
	// An ALLOWLIST, not a null check, and the difference is a defect this caught. `type` is
	// `string | null` in the database and typed as a union here, so a null check looks sufficient;
	// it is not, because an untyped caller reaches this with `undefined` and an older row could
	// hold any string. Both used to fall through and put the value straight into the key, so a
	// missing direction produced a key reading `...|undefined` rather than no key at all, and that
	// row would then deduplicate against every other row with a missing direction.
	//
	// The rule is the one the key exists for: a value that does not determine the transaction must
	// not enter the string that identifies it.
	if (!row.keyed || (row.type !== 'income' && row.type !== 'expense')) return null;
	return [
		DEDUPE_KEY_MARKER,
		row.date,
		encodeKeyField(foldLabelForSource(row.source, row.label)),
		Math.abs(row.amountCents),
		row.type,
		encodeKeyField(row.accountId),
		encodeKeyField(row.currency),
		row.exponent
	].join('|');
}

/**
 * Everything a provider-reference key carries before the reference itself. The one place the id a
 * bank account is stored under enters a key, so a change of that id rewrites this and nothing else
 * (#1996, `banking/sync/accountIdentity.ts`).
 */
export function providerKeyPrefix(source: string, providerAccountId: string): string {
	return (
		[DEDUPE_KEY_MARKER, encodeKeyField(source)].join('|') + providerKeyScope(providerAccountId)
	);
}

/** The part of that prefix that names the account, delimiters included, whatever the source. */
export function providerKeyScope(providerAccountId: string): string {
	return `|${encodeKeyField(providerAccountId)}|`;
}

/**
 * The provider-reference key, or null when this row does not have one.
 *
 * Built from the row's OWN `source` rather than from a hardcoded provider name, which is what
 * makes it recomputable: the string a stored row must reproduce is the string its source produced.
 * The mock connector never reaches this branch because it emits no entry reference.
 */
export function buildProviderRowKey(row: KeyableRow): string | null {
	if (!row.keyed) return null;
	const reference = row.entryReference?.trim() ?? '';
	if (!row.providerAccountId || !reference) return null;
	return providerKeyPrefix(row.source, row.providerAccountId) + encodeKeyField(reference);
}

/**
 * What a key says of its transaction whatever the account: its hash with the account's field left
 * empty, for a deleted transaction (#1870). The account changes its id at a restore and, in a provider
 * key, at a new bank consent. Null for no key, or one from before this version.
 *
 * Splitting is exact: `encodeKeyField` leaves no delimiter in a field. The two shapes have 9 fields
 * (`contentFieldsOf` and the ordinal) and 4 (`buildProviderRowKey`).
 */
export function accountlessKeyHash(dedupeKey: string | null | undefined): string | null {
	const fields = dedupeKey?.split('|') ?? [];
	const account = { 9: 5, 4: 2 }[fields.length];
	if (fields[0] !== DEDUPE_KEY_MARKER || account === undefined) return null;
	fields[account] = '';
	return computeDedupeKeyHash(fields.join('|'));
}

/**
 * Every row's key, by id, with ordinals dense-numbered within each group in `rows` order.
 *
 * **The caller decides the order and gets a deterministic answer**, which is what makes a second
 * pass over an already-converged table write nothing.
 *
 * Dense numbering over a group's members is INJECTIVE, so two members cannot receive one key. That
 * is the whole collision argument, and it holds whatever key version each row arrived on. The
 * narrower argument (a v3 group is a v2 group plus a field, so groups only shrink) says nothing
 * about a v1 row, which has no ordinal at all, and v1 rows are most of what is stored on a real
 * install.
 *
 * `isTaken` names the keys no row may be numbered on: those of stored rows a batch leaves out
 * (`storedExportRows.ts`), and at a restore those of deleted transactions (#1870).
 */
export function assignDedupeKeys(
	rows: KeyableRow[],
	isTaken: (key: string, row: KeyableRow) => boolean = () => false
): Map<string, string | null> {
	const keys = new Map<string, string | null>();
	const seenPerGroup = new Map<string, number>();

	for (const row of rows) {
		const providerKey = buildProviderRowKey(row);
		if (providerKey) {
			keys.set(row.id, providerKey);
			continue;
		}

		const content = contentFieldsOf(row);
		if (content === null) {
			keys.set(row.id, null);
			continue;
		}

		// Numbered within the group, which is the key minus the ordinal. The ordinal is LAST, so
		// the group is a literal PREFIX of the key: one expression builds both and there is no
		// second copy of the group to drift from it.
		let occurrence = seenPerGroup.get(content) ?? 0;
		while (isTaken(`${content}|${occurrence}`, row)) occurrence += 1;
		seenPerGroup.set(content, occurrence + 1);
		keys.set(row.id, `${content}|${occurrence}`);
	}

	return keys;
}

/**
 * The bucket a batch is about to be written into, in the terms the key needs.
 *
 * `source` is the value these rows will be STORED with, which is not always the one the parser put
 * on them: a Revolut file parses into transactions carrying `source: 'csv'` while the batch stores
 * them as `revolut`. The recompute reads the stored value, so the key must be built from it or the
 * two would disagree on every Revolut row.
 */
export interface BatchDenomination {
	accountId: string;
	source: string;
	currency: string;
	exponent: number;
	providerAccountId: string | null;
}

/**
 * Keys for a batch about to be written, in the batch's own order.
 *
 * **The ordinal is handed out here rather than at parse time, and that is a deliberate behaviour
 * change.** Every profile used to take its ordinal from a per-parse counter when it built the
 * fingerprint, and `validateTransaction` runs afterwards, so a row the parser reached and then
 * refused consumed an ordinal no stored row carried. MEASURED (`occurrenceGap.db-smoke.ts`): three
 * identical rows whose middle one is refused for a too-long category stored ordinals {0, 2}. A
 * recompute that numbers stored rows densely would then change an already-stored row's key, which
 * is exactly what the restore and the migration must not do. Numbering the rows being WRITTEN
 * closes that gap permanently.
 *
 * Called by the write path AND by the collision check, so the fingerprints a run is compared on are
 * the fingerprints it would store.
 *
 * The counter is per call, which preserves the property the old per-parse counter had and for the
 * same reason: sharing one across two files would number the second file's rows as continuations
 * of the first, so the same statement uploaded twice would key differently the second time and
 * import again. One provider fetch is one call even when it spans several pages, because the sync
 * service collects every page before persisting.
 */
export function assignDedupeKeysForBatch(
	transactions: ImportedTransaction[],
	bucket: BatchDenomination,
	takenKeyHashes?: ReadonlySet<string>
): Array<string | null> {
	const keys = assignDedupeKeys(
		transactions.map((transaction, index) => ({
			id: String(index),
			source: bucket.source,
			accountId: bucket.accountId,
			date: transaction.date,
			label: transaction.label,
			amountCents: transaction.amountCents,
			type: transaction.metadata.type,
			currency: bucket.currency,
			exponent: bucket.exponent,
			providerAccountId: bucket.providerAccountId,
			// The provider's per-account entry reference on the bank path. On the CSV path this
			// field carries a statement's own reference (banque-populaire sets one), which is why
			// the provider branch is gated on `providerAccountId` and not on this being present:
			// a CSV bucket has no provider account, so a reference there can never build a key.
			entryReference: transaction.metadata.reference || null,
			keyed: true
		})),
		takenKeyHashes?.size ? (key) => takenKeyHashes.has(computeDedupeKeyHash(key)) : undefined
	);
	return transactions.map((_, index) => keys.get(String(index)) ?? null);
}
