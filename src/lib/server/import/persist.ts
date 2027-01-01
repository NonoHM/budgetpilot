import { lockMember } from '$lib/server/receipts/removals';
import { stopLoanWithin } from '$lib/server/net-worth/loan';
import { DEFAULT_DENOMINATION, type Denomination } from '$lib/domain/money';
import { toBucketExponent } from './bucketExponent';
import { withoutStoredExportRows } from './storedExportRows';
import { applyCategoryRules } from '$lib/server/categorization/rules';
import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { hashFingerprint } from '$lib/server/import/utils/safety';
import { anonymizeDetailText } from '$lib/server/transactions/anonymize';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { institutionForSource } from '$lib/server/import/accountBackfill';
import type { DateOrder } from './dateOrder';
import { GENERIC_BUCKET_STORED_NAME, MAX_ACCOUNT_NAME_LENGTH } from '$lib/domain/account';
import { computeDedupeKeyHash, dedupeKeyUpdate } from '$lib/server/import/dedupeKey';
import { findDeletion } from '$lib/server/import/deletedTransactions';
import { followProviderAccount } from '$lib/server/import/providerKeys';
import { assignDedupeKeysForBatch } from '$lib/server/import/dedupeRecompute';
import { withMemberLock } from '$lib/server/database/memberTransaction';
import {
	isTransientWriteConflict,
	isUniqueConstraintViolation,
	withConcurrentWriteRetry
} from '$lib/server/database/upsert';
import { replaceSplitsWithin, type SplitInput } from '$lib/server/transactions/splits';
import type { ImportedTransaction } from './types';
import {
	declaredCurrencyRefusal,
	DeclaredCurrencyMismatchError,
	rowDeclarations
} from './declaredCurrency';

/**
 * Shared import persistence — the single write path for every transaction source that
 * converges on ImportedTransaction[] (CSV profiles today, bank connectors at bank-sync
 * step 4). Extracted verbatim from routes/import/+page.server.ts: dedup semantics
 * (metadata.deduplicationKey lookup + P2002 fallback), category upsert, metadataJson
 * shape and the "link applied only on bucket creation" rule are all preserved.
 *
 * Every function here takes an explicit userId coming from the caller's
 * `requireUser(locals.user)` — never from client input.
 */

const METADATA_CELL_ANONYMIZE_LIMIT = 18;

/** PII-masking applied to any raw CSV cell before it is persisted or previewed. */
export function anonymizeImportCell(value: string): string {
	return anonymizeDetailText(value, METADATA_CELL_ANONYMIZE_LIMIT);
}

export interface ImportBucketInput {
	userId: string;
	name: string;
	source: string;
	/**
	 * What this bucket's amounts are denominated in, as a PAIR.
	 *
	 * One field and not two, so a caller cannot pass a currency without an exponent. That is the
	 * whole rule the columns exist for: a bucket created under a non-euro currency with no exponent
	 * beside it is ambiguous forever, and an optional `currency?: string` beside an optional
	 * `exponent?: number` is exactly the shape that lets somebody supply one. Omitted entirely means
	 * the application default (`DEFAULT_DENOMINATION`).
	 */
	denomination?: { currency: string; exponent: number };
	/**
	 * Applied only when the bucket is first created — an existing bucket's link is never silently
	 * changed by a later import.
	 *
	 * ONE CALLER SETS THIS, and naming it is the point: `banking/sync/service.ts`, where the
	 * provider hands over an account that IS a net worth line. The CSV import path used to set it
	 * too, from a control on the upload form, and that control answered « which net worth line does
	 * this bucket feed » on a screen asking « where does this file go ». It was removed with the
	 * rest of that question; the link is now set on the Comptes screen, where the subject is an
	 * account rather than a file.
	 */
	netWorthAccountId?: string | null;
	/**
	 * The proper noun for the bank, when the source names one. Create-only, like every field
	 * around it.
	 *
	 * Set at creation rather than left to the boot backfill, and the reason is convergence rather
	 * than tidiness: `accountsPendingWhere()` is `{ source in NAMEABLE_SOURCES, institution: null }`,
	 * so a bucket born with a null institution keeps that predicate true and makes the once-only
	 * boot pass run again on every start, for ever, rewriting the same row each time.
	 */
	institution?: string | null;
	/** Same create-only semantics; set by the bank-sync service (step 4), never by CSV imports. */
	bankConnectionId?: string | null;
	/**
	 * Provider-side account uid, bank-sync only. When set, the bucket is resolved by
	 * (userId, source, providerAccountId) FIRST — the stable mapping — and the name only
	 * matters at creation time (disambiguated if another bucket already holds it, so two
	 * provider accounts can never silently merge into one bucket).
	 */
	providerAccountId?: string | null;
	/**
	 * Provider-side cash account type (bank-sync only), same create-only semantics as
	 * providerAccountId — captured once at bucket creation, never overwritten by a later
	 * sync. Non-sensitive metadata; feeds a NetWorthAccount type suggestion, never
	 * authoritative (see domain/netWorth.ts's suggestNetWorthAccountType).
	 */
	providerCashAccountType?: string | null;
}

export interface ImportBucketResult {
	accountId: string;
	/** false when the bucket already existed, meaning every create-only field above was ignored. */
	created: boolean;
}

/**
 * Longest bucket name written to `Account.name`, matching the cap the net worth and savings
 * goal services already apply to their own names.
 *
 * A bucket name is not always the app's to choose: on the bank-sync path it is whatever the
 * bank called the account (`toConnectorAccount`, from the provider's `name` or `product`), and
 * the connector puts no bound on it. `Account.name` is the one indexed column an outside party
 * can therefore overflow, and MySQL rejects the write rather than truncating it, so an
 * uncapped name is a sync that fails on one provider only. Capping here rather than in
 * `sanitizeImportedText()` keeps the bound on the column that has one: labels and notes are
 * `@db.Text` and want no cap.
 *
 * Leaves room for the ` · xxxxxx` disambiguation suffix appended below (9 characters), and the
 * column itself is `varchar(255)` on MySQL, so a name from before this cap still restores.
 */
const MAX_BUCKET_NAME_LENGTH = MAX_ACCOUNT_NAME_LENGTH;

function capBucketName(name: string): string {
	if (name.length <= MAX_BUCKET_NAME_LENGTH) return name;

	// Cut on characters, not UTF-16 code units: slicing mid-surrogate leaves a lone half that is
	// not valid UTF-8, which MySQL's utf8mb4 rejects. `Array.from` iterates code points, so an
	// emoji or any astral character is kept whole or dropped whole.
	const capped = Array.from(name).slice(0, MAX_BUCKET_NAME_LENGTH).join('').trim();

	// A name that is only whitespace past the cut would trim to nothing, and an empty bucket
	// name is worse than a long one: it collides with every other empty-named bucket under
	// (userId, name, source). Keep the untrimmed cut in that case.
	return capped || Array.from(name).slice(0, MAX_BUCKET_NAME_LENGTH).join('');
}

/**
 * What a caller learns about the bucket a run will land on, when it exists.
 *
 * Carries the denomination because the deduplication key does: an amount is identified by its
 * magnitude AND what that magnitude is denominated in, so a reader of the key needs both.
 * `bankConnectionId` is here for the resolver's relink rule and is ignored by everyone else.
 */
export interface ImportBucketAccount {
	accountId: string;
	currency: string;
	exponent: number;
	providerAccountId: string | null;
	bankConnectionId: string | null;
}

/**
 * One shape for both lookups, so a caller cannot get a bucket that answers fewer questions
 * depending on which query happened to find it.
 */
const BUCKET_SELECT = {
	id: true,
	currency: true,
	exponent: true,
	providerAccountId: true,
	bankConnectionId: true
} as const;

type BucketRow = {
	id: string;
	currency: string;
	exponent: number;
	providerAccountId: string | null;
	bankConnectionId: string | null;
};

function toBucketAccount(row: BucketRow | null): ImportBucketAccount | null {
	return row === null
		? null
		: {
				accountId: row.id,
				currency: row.currency,
				exponent: row.exponent,
				providerAccountId: row.providerAccountId,
				bankConnectionId: row.bankConnectionId
			};
}

/** The stable mapping: a provider account belongs to exactly one bucket, whatever it is called. */
function findBucketByProviderAccount(
	userId: string,
	source: string,
	providerAccountId: string
): Promise<BucketRow | null> {
	return prisma.account.findFirst({
		where: { userId, source, providerAccountId },
		select: BUCKET_SELECT
	});
}

/**
 * Folded match, like categories: a bucket named "Courses" and an import announcing "courses" are
 * the same bucket, and creating a second one would split the history.
 *
 * Ordered, unlike the category lookup next door, because more than one row can match here.
 * `Account` is the one name-keyed table with no unique constraint on its key: the name-key backfill
 * deliberately refuses to merge two buckets carrying conflicting bank or net-worth links, and
 * leaves both in place. An unordered `findFirst` would then be free to answer with a different
 * bucket on each call, stable on SQLite and arbitrary on PostgreSQL, and the same import would
 * scatter its rows. Oldest first, matching the survivor rule the merge plan uses, so both agree on
 * which bucket is the real one.
 *
 * Takes the CAPPED name. A bucket created from a long provider name was stored capped, so its
 * stored `nameKey` is the capped one, and folding the uncapped name would miss the bucket that
 * exists.
 */
function findBucketByFoldedName(
	userId: string,
	cappedName: string,
	source: string
): Promise<BucketRow | null> {
	return prisma.account.findFirst({
		where: { userId, nameKey: computeNameKey(cappedName), source },
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
		select: BUCKET_SELECT
	});
}

/**
 * The bucket a run would land on, WITHOUT creating one. Null when it does not exist yet.
 *
 * Exists because the deduplication key carries the `Account.id` a row lands on, and
 * `findCollidingBatch` compares keys against the database before anything is written. So the
 * collision check needs the bucket, and it must not bring one into being: `resolveImportBucketAccount`
 * reports whether it CREATED the bucket, the import summary turns that into "your destination
 * account was applied" or "ignored", and creating the bucket during a check would make the next
 * run report "ignored" about a run the user had cancelled.
 *
 * **Null is exact rather than lenient.** A bucket that does not exist holds no transactions, so no
 * stored key can carry its id, so a fingerprint comparison against it has nothing to find. The
 * caller passing an empty key list on this answer computes the same verdict as one passing keys
 * that match nothing.
 *
 * Composed from the same two lookups the resolver uses, in the same order, which is what keeps the
 * read path and the write path agreeing about which bucket a run lands on. Note the provider case:
 * when a provider account has no bucket yet the answer is null EVEN IF the name is taken, because
 * the resolver disambiguates that name into a new bucket rather than reusing the one holding it.
 */
export async function findImportBucketAccount(input: {
	userId: string;
	name: string;
	source: string;
	providerAccountId?: string | null;
}): Promise<ImportBucketAccount | null> {
	if (input.providerAccountId) {
		return toBucketAccount(
			await findBucketByProviderAccount(input.userId, input.source, input.providerAccountId)
		);
	}
	return toBucketAccount(
		await findBucketByFoldedName(input.userId, capBucketName(input.name), input.source)
	);
}

/**
 * Resolves (or creates) the technical Account bucket a batch of imported transactions
 * lands on, keyed by the (userId, name, source) unique constraint.
 */
export async function resolveImportBucketAccount(
	input: ImportBucketInput
): Promise<ImportBucketResult> {
	if (input.providerAccountId) {
		const byProviderAccount = await findBucketByProviderAccount(
			input.userId,
			input.source,
			input.providerAccountId
		);
		if (byProviderAccount) {
			// Exception to the create-only rule, and the ONLY allowed relink: the bucket
			// orphaned by a connection deletion (onDelete: SetNull), or held by a connection that can
			// no longer sync, is attached to the consent that covers its bank account now. The second
			// is a member who connects the bank again instead of renewing (#1996): left where it was,
			// the bucket would stay on a dead consent and the new connection would feed nothing. A
			// link to a connection that still works is never overwritten.
			if (
				input.bankConnectionId &&
				byProviderAccount.bankConnectionId !== input.bankConnectionId &&
				!(await canStillSync(input.userId, byProviderAccount.bankConnectionId))
			) {
				const { bankConnectionId } = input;
				await prisma.$transaction(async (tx) => {
					await lockMember(tx, input.userId);
					const { netWorthAccountId } = await tx.account.update({
						where: { id: byProviderAccount.id, userId: input.userId },
						data: { bankConnectionId },
						select: { netWorthAccountId: true }
					});
					// The bank states this balance again, as when the link is made (#191).
					if (netWorthAccountId) {
						await stopLoanWithin(tx, input.userId, netWorthAccountId, new Date());
					}
				});
			}
			return { accountId: byProviderAccount.id, created: false };
		}
	}

	let name = capBucketName(input.name);
	const existing = await findBucketByFoldedName(input.userId, name, input.source);
	if (existing) {
		if (!input.providerAccountId) return { accountId: existing.id, created: false };
		// The name is held by a bucket mapped to a DIFFERENT provider account (or none):
		// disambiguate with an opaque suffix (never the raw uid) instead of merging.
		name = `${name} · ${hashFingerprint(input.providerAccountId).slice(0, 6)}`;
	}

	let account = await upsertBucket(input, name);
	// #1104. The upsert can answer with a row this call did not create. On MySQL the index compares
	// `name` under `utf8mb4_unicode_ci`, which equates names the folded lookup above rightly keeps
	// apart ("Straße"/"Strasse", any two emoji); on every engine a renamed bucket can hold the exact
	// name asked for. The provider path checks the answer on its provider id; the by-source path,
	// which has no identifier to check, on its name.
	if (!input.providerAccountId) {
		// Only the by-source door, where a row of another name is archived by elimination, and
		// `created: false` is what sends the question back to the user there. Byte equality,
		// because it holds under any collation.
		return { accountId: account.id, created: account.name === name };
	}
	// B's own bucket was looked up first, so a row not carrying B's provider id belongs to someone
	// else: disambiguate as the folded hit does, once more if that hit already did. A second miss
	// refuses rather than files B anywhere.
	if (account.providerAccountId !== input.providerAccountId) {
		name = `${name} · ${hashFingerprint(input.providerAccountId).slice(0, 6)}`;
		account = await upsertBucket(input, name);
		if (account.providerAccountId !== input.providerAccountId) {
			throw new Error('Import bucket name is held by another account');
		}
	}
	return { accountId: account.id, created: true };
}

/** False for no connection at all, and for one whose consent is over or refused by the bank. */
async function canStillSync(userId: string, bankConnectionId: string | null): Promise<boolean> {
	if (bankConnectionId === null) return false;
	const connection = await prisma.bankConnection.findFirst({
		where: { id: bankConnectionId, userId },
		select: { status: true, consentExpiresAt: true }
	});
	return (
		connection?.status === 'active' &&
		(connection.consentExpiresAt === null || connection.consentExpiresAt > new Date())
	);
}

function upsertBucket(input: ImportBucketInput, name: string) {
	// Upsert (not create) so a concurrent first import of the same bucket cannot throw, wrapped
	// because the empty update below costs it Prisma's atomic form (server/database/upsert.ts).
	return withConcurrentWriteRetry(() =>
		prisma.account.upsert({
			where: { userId_name_source: { userId: input.userId, name, source: input.source } },
			update: {},
			create: {
				...(input.denomination ?? DEFAULT_DENOMINATION),
				userId: input.userId,
				name,
				nameKey: computeNameKey(name),
				source: input.source,
				netWorthAccountId: input.netWorthAccountId ?? null,
				institution: input.institution ?? null,
				bankConnectionId: input.bankConnectionId ?? null,
				providerAccountId: input.providerAccountId ?? null,
				providerCashAccountType: input.providerCashAccountType ?? null
			},
			select: { id: true, name: true, providerAccountId: true }
		})
	);
}

/**
 * The bucket for a statement the user has DESIGNATED, resolved by the id they chose.
 *
 * ## Why this exists beside `resolveImportBucketAccount` rather than replacing it
 *
 * The sibling above resolves by NAME, and that is the measured hazard this piece removes: rename a
 * bucket while name resolution is live and the next import reports `created=true`, a second bucket
 * appears, and the same statement imports again. It stays for the bank-sync path, which resolves by
 * `(userId, source, providerAccountId)` and legitimately CREATES a bucket the user never named.
 * The CSV routes stop calling it.
 *
 * ## `accountId` ARRIVES FROM THE CLIENT, SO IT IS A CLAIM RATHER THAN A FACT
 *
 * `userId` is in the SAME where clause, never as a check afterwards, because a check afterwards is
 * a second statement someone can delete without the first one failing. A reference that does not
 * resolve is refused as NOT FOUND, and not-yours and not-found are deliberately ONE answer: two
 * different messages would turn this into an oracle for enumerating other users' account ids.
 *
 * The refusal never names the id. An error message travels, through a log line, a screenshot, a
 * ticket and a clipboard. ASVS 5.0.0 `v5.0.0-8.2.2` is the row; the scoped where clause is the
 * control, and `resolveByChosenId.db-smoke.ts` is the attack. That file is a db-smoke and not a
 * unit spec on purpose: a fake decides what `findFirst` returns, so « the query was scoped » and
 * « the fake returned nothing » are the same green.
 */
export class ImportBucketAccountError extends Error {
	/**
	 * WHY THIS IS A CLASS AND NOT A MESSAGE THE CALLER MATCHES ON.
	 *
	 * The route has to tell two refusals apart to say what to DO about each, and matching on error
	 * text would put the caller and the thrower on one source: the two sides of that comparison
	 * would be the same string, so the check would pass by construction and stop meaning anything
	 * the day someone rewords the message. `reason` is the thing the route branches on; the message
	 * is for humans reading a log, and neither is derived from the other.
	 */
	readonly reason: 'not-found' | 'archived';

	constructor(reason: 'not-found' | 'archived') {
		super(
			reason === 'archived'
				? 'Import bucket account is archived'
				: 'Import bucket account not found'
		);
		this.reason = reason;
		this.name = 'ImportBucketAccountError';
	}
}

export async function resolveImportBucketAccountById(input: {
	userId: string;
	accountId: string;
}): Promise<ImportBucketAccount> {
	const account = await prisma.account.findFirst({
		where: { id: input.accountId, userId: input.userId },
		select: { ...BUCKET_SELECT, archivedAt: true }
	});
	const bucket = toBucketAccount(account);
	if (bucket === null) {
		throw new ImportBucketAccountError('not-found');
	}
	/**
	 * An ARCHIVED account is refused, and refused DIFFERENTLY, which is deliberate rather than an
	 * inconsistency with the paragraph above.
	 *
	 * Not-yours and not-found are one answer because the person asking may not be the owner. This
	 * one they own: the plate keeps an archived account off the panel, so reaching here at all takes
	 * a hand-made request or an account archived in another tab mid-designation. Saying « archived »
	 * to its owner discloses nothing they do not already have, and it is the only version of the
	 * sentence that tells them what to do next. Silence here would send them back to a panel that
	 * does not contain the account they just chose.
	 */
	if (account?.archivedAt) {
		throw new ImportBucketAccountError('archived');
	}
	return bucket;
}

export type ImportBucketBySourceResolution =
	{ kind: 'resolved'; bucket: ImportBucketAccount; created: boolean } | { kind: 'ambiguous' };

/**
 * The destination for the AUTO path, which has no account row to ask with.
 *
 * `/import` imports a recognised file without ever showing the designation screen, so unlike the
 * designated path there is no `accountId` in the request. It used to resolve
 * `(name: 'Compte import CSV', source)`, and that stopped working the moment the boot backfill
 * started renaming buckets: MEASURED on this branch before the fix, the lookup came back empty,
 * reported `created=true`, and left `buckets=2` for one user's Banque Populaire history. That is
 * the silent history duplication this whole piece exists to remove, caused by the fix for it, and
 * it is the second of Task 6's three reasons for being one commit.
 *
 * ## The source is the key now, and where it stops being enough it REFUSES
 *
 * One non-archived account of that source is every install that exists today, so this is
 * behaviour-preserving rather than new. Two is the state this piece newly makes reachable, and
 * there is no honest way to choose between them from the file alone: taking the first is how a
 * statement lands in the wrong account silently, which is the exact defect being repaired. So it
 * hands the question back, and the caller sends the user to the screen that can ask.
 *
 * `userId` is in the SAME where clause as `source`. A source is not a secret and every customer of
 * one bank shares it, so a query on `source` alone would resolve onto somebody else's account.
 *
 * An archived account is not a candidate. It keeps the imports it already has; what it must not do
 * is silently receive new ones on the one path that shows the user nothing.
 */
export type ImportBucketSourceLookup =
	| { kind: 'one'; bucket: ImportBucketAccount }
	| { kind: 'none' }
	/**
	 * WHICH accounts are ambiguous, not only that they are.
	 *
	 * The list is what lets the caller check a file-named account against the accounts of THIS
	 * source. `resolveStatementAccount` searches every destination the user holds, so a rank 1
	 * answer can name an account of another bank that happens to hold the same four trailing
	 * characters, and `assertDiscriminantFree` guarantees the fragment is unique WITHOUT
	 * guaranteeing its account shares this file's source. Answering with the count alone made that
	 * check unwritable, which is why it was not written.
	 */
	| { kind: 'ambiguous'; candidates: ImportBucketAccount[] };

/**
 * The same question WITHOUT creating anything, because one caller must not create.
 *
 * The collision check on `/import` builds its fingerprints against the destination account and runs
 * BEFORE the user has confirmed anything. Creating the bucket there would make the next run report
 * the user's destination choice as « ignored », because that sentence is derived from whether the
 * bucket was created. A run the user abandons must leave no row behind either.
 *
 * Split out rather than given a `create: false` flag: a boolean parameter that changes whether a
 * function writes is the shape where a caller reads the call site and cannot tell.
 */
export async function findImportBucketAccountBySource(input: {
	userId: string;
	source: string;
}): Promise<ImportBucketSourceLookup> {
	const candidates = await prisma.account.findMany({
		where: { userId: input.userId, source: input.source, archivedAt: null },
		select: BUCKET_SELECT,
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
	});
	if (candidates.length > 1) {
		// `toBucketAccount` per row rather than the rows themselves: the caller compares ids and the
		// write path takes a bucket, and handing back two shapes of the same account is how the two
		// drift. `filter` is unreachable by construction (a selected row is never null) and is here
		// so the type is honest rather than asserted.
		return {
			kind: 'ambiguous',
			candidates: candidates
				.map((candidate) => toBucketAccount(candidate))
				.filter((bucket): bucket is ImportBucketAccount => bucket !== null)
		};
	}
	const existing = toBucketAccount(candidates[0] ?? null);
	return existing === null ? { kind: 'none' } : { kind: 'one', bucket: existing };
}

export async function resolveImportBucketAccountBySource(input: {
	userId: string;
	source: string;
	/** What a bucket that does not exist yet is created in; the default when absent. */
	denomination?: Denomination;
}): Promise<ImportBucketBySourceResolution> {
	const denomination = input.denomination ?? DEFAULT_DENOMINATION;
	const found = await findImportBucketAccountBySource(input);
	if (found.kind === 'ambiguous') return { kind: 'ambiguous' };
	if (found.kind === 'one') return { kind: 'resolved', bucket: found.bucket, created: false };

	const institution = institutionForSource(input.source);
	// The sibling above is reused for the CREATE alone, so the upsert, the concurrent-write retry
	// and the name cap stay in one place. Resolving by name is safe HERE in a way it was not safe
	// on the routes: the name is derived from the source on the line above, rather than being a
	// constant that a later rename can invalidate.
	const created = await resolveImportBucketAccount({
		userId: input.userId,
		name: institution ?? GENERIC_BUCKET_STORED_NAME,
		source: input.source,
		institution,
		denomination
	});
	/**
	 * `created: false` here has exactly one cause, and it is worth spelling out because it reads
	 * like a missing case.
	 *
	 * The lookup above found no NON-ARCHIVED account of this source, so if the upsert nonetheless
	 * found an existing row holding `(userId, name, source)`, that row is archived by elimination.
	 * `@@unique` means a second one cannot be made beside it, and filing into it is precisely the
	 * behaviour archiving exists to prevent, so the question goes back to the user.
	 *
	 * Derived rather than re-queried: reading the row again to ask whether it is archived would be
	 * a second statement someone can delete without the first one failing, and the answer is
	 * already determined by the two facts above.
	 */
	if (!created.created) return { kind: 'ambiguous' };
	return {
		kind: 'resolved',
		bucket: {
			accountId: created.accountId,
			currency: denomination.currency,
			exponent: denomination.exponent,
			providerAccountId: null,
			bankConnectionId: null
		},
		created: true
	};
}

export interface CreateImportBatchInput {
	userId: string;
	source: string;
	fileName: string;
	profile: string;
	rowCount: number;
	invalidRows: number;
	/**
	 * The account this statement is filed into. REQUIRED here while the column is nullable, and the
	 * asymmetry is the point.
	 *
	 * The column has to accept null, because a batch imported before this shipped genuinely has no
	 * account until the boot backfill reads its own transactions. This input does not, because the
	 * application always knows which bucket it just resolved. So history may be null and nothing
	 * new ever is, which is what makes the backfill a one-time pass rather than a permanent
	 * cleanup running behind a writer that keeps producing more work for it.
	 */
	accountId: string;
	/** ISO dates (YYYY-MM-DD) or null when the batch has no valid dated row. */
	period: { from: string | null; to: string | null };
	/**
	 * The correspondance this batch was read through, when there was one.
	 *
	 * What makes a memorised mapping reachable from `/imports` afterwards. Both mapped paths pass
	 * it: the run that designates and every later run that is recognised. Null everywhere else,
	 * which is the five auto-detected profiles and every batch imported before the mapping path.
	 */
	columnMappingId?: string | null;
	/**
	 * Which reading this import APPLIED to ambiguous date cells, or null when it took none.
	 *
	 * NULL IS A REAL STATE AND NOT AN ABSENCE OF CARE, and it now covers two populations rather
	 * than one, which is why this sentence exists. A batch written before the column had a writer
	 * used an order nobody recorded, so nothing may offer to reinterpret it. A batch from a bank
	 * CONNECTION parsed no CSV and took no such decision at all, so there is nothing to record.
	 * Both are honestly null, and the invariant that matters holds for both: a null batch is never
	 * offered a reinterpretation.
	 *
	 * Optional here rather than required, and the asymmetry is deliberate in the opposite direction
	 * from `accountId` above. The application does NOT always know an order: the provider sync path
	 * genuinely has none, so forcing a value would make that caller invent one.
	 */
	dateOrder?: DateOrder | null;
}

/**
 * How the write step failed, as a closed set, and the whole of what a caller may branch on.
 *
 * `not-found`: a reference this step was handed (`accountId`, `importBatchId`) does not resolve
 * for this user, so NOTHING was written. Not-yours and not-found are one answer, for the reason
 * `ImportBucketAccountError` gives (an oracle for other users' ids), and the refusal names no id.
 *
 * `failed`: something threw once the step was under way. `landedRows` is what the LEDGER holds
 * for this batch, read back rather than accumulated, or `null` when the ledger could not be read
 * either. Null is a real state and not a zero: the database that failed the row may be the one
 * that fails the count, and « nothing was saved » would then be a guess stated as a fact (#662).
 */
export type ImportWriteFailure =
	{ kind: 'not-found' } | { kind: 'failed'; landedRows: number | null };

/**
 * The only exception the write step lets out besides `DeclaredCurrencyMismatchError`.
 *
 * A class carrying a closed union rather than a message to match on, for the reason
 * `ImportBucketAccountError` gives. The underlying error travels as `cause` and is never part of
 * the message: a Prisma message can quote the arguments of the call that failed, which here are a
 * user's transactions, so it must not reach a page (ASVS v5.0.0-16.5.1).
 */
export class ImportWriteError extends Error {
	readonly failure: ImportWriteFailure;

	constructor(failure: ImportWriteFailure, options?: { cause?: unknown }) {
		super(
			failure.kind === 'not-found'
				? 'Import reference not found for this user'
				: 'Import write step failed',
			options
		);
		this.failure = failure;
		this.name = 'ImportWriteError';
	}
}

/**
 * Removes a batch the write step created and filed nothing under (#662, D3 contradiction pass).
 *
 * « Holds no rows » is a clause of the DELETE itself, not a check before it, so this cannot remove a
 * batch that has transactions, whatever its caller believed: a row landing between a count and a
 * delete would otherwise be orphaned. Scoped by `userId` in the same where clause (#596). Returns
 * whether a batch was removed.
 */
export async function deleteEmptyImportBatch(
	userId: string,
	importBatchId: string
): Promise<boolean> {
	const removed = await prisma.importBatch.deleteMany({
		where: { id: importBatchId, userId, transactions: { none: {} } }
	});
	return removed.count === 1;
}

/**
 * Creates the ImportBatch row a persistence run reports into; returns its id.
 *
 * #596, one function over: the account the batch is filed on, and the correspondance it links to
 * when there is one, are read with `userId` in the SAME where clause before the batch exists, so a
 * foreign `accountId` or `columnMappingId` creates no batch at all. Every
 * caller resolves the account first today; this makes the property the function's own rather than
 * its callers', which is the shape #596 names. `writeStep.db-smoke.ts` is the attack.
 */
export async function createImportBatch(input: CreateImportBatchInput): Promise<string> {
	return (await createImportBatchRow(input)).id;
}

/**
 * `createImportBatch`, returning the instant the batch was created as well: the timestamp `/imports`
 * names the import BY (`CONTEXT.md`, « Import »), which the write step's failure sentence needs to
 * say which import to delete (D3). Read off the row the database wrote, never the clock here.
 */
export async function createImportBatchRow(
	input: CreateImportBatchInput
): Promise<{ id: string; createdAt: Date }> {
	const account = await prisma.account.findFirst({
		where: { id: input.accountId, userId: input.userId },
		select: { id: true }
	});
	if (!account) throw new ImportWriteError({ kind: 'not-found' });
	// The same claim for the correspondance the batch links to: a batch of this user's linked to
	// another user's mapping would open THAT user's recap from this user's `/imports`. Checked only
	// when one is named; null is the ordinary case of every auto-detected profile.
	if (input.columnMappingId) {
		const mapping = await prisma.columnMapping.findFirst({
			where: { id: input.columnMappingId, userId: input.userId },
			select: { id: true }
		});
		if (!mapping) throw new ImportWriteError({ kind: 'not-found' });
	}

	const batch = await prisma.importBatch.create({
		data: {
			userId: input.userId,
			accountId: input.accountId,
			source: input.source,
			fileName: input.fileName,
			profile: input.profile,
			rowCount: input.rowCount,
			invalidRows: input.invalidRows,
			columnMappingId: input.columnMappingId ?? null,
			periodStart: input.period.from ? new Date(`${input.period.from}T00:00:00.000Z`) : null,
			periodEnd: input.period.to ? new Date(`${input.period.to}T00:00:00.000Z`) : null,
			dateOrder: input.dateOrder ?? null
		}
	});
	return { id: batch.id, createdAt: batch.createdAt };
}

export interface PersistImportedTransactionsInput {
	userId: string;
	accountId: string;
	importBatchId: string;
	/** Transaction.source value (e.g. 'csv', 'revolut', a bank provider id). */
	source: string;
	transactions: ImportedTransaction[];
	/** Duplicates already detected upstream (e.g. at CSV parse time) — folded into the batch's final duplicateRows. */
	parseDuplicateRows?: number;
	/**
	 * The batch this import replaces under the member's consent (a correction, « Revoir les
	 * colonnes »). Its rows are not mirrors (#1207 C2c-S1, final-code pass F1): the replace deletes
	 * them after this write, so a row skipped against one of them would end up stored zero times.
	 * The collision guard excludes the same batch for the same reason (`excludeBatchId`).
	 */
	replacesBatchId?: string;
}

export interface PersistImportedTransactionsResult {
	importedRows: number;
	/** parseDuplicateRows + rows skipped here because their dedupeKey already exists, mirrors included. */
	duplicateRows: number;
	/**
	 * Rows skipped because a row with the other direction is already stored for them (#1207
	 * C2c-S1): a statement imported before the sign question, now answered. Never inserted, never
	 * rewriting the stored row; the member changes the stored one on Transactions if it is wrong.
	 */
	mirrorRows: number;
	/**
	 * The deletions that kept a row out (#1870): the member deleted it, and can bring it back with these
	 * ids (`bringBackDeleted`). Also counted in `duplicateRows`.
	 */
	leftOutIds: string[];
	importedDebitCents: number;
	importedCreditCents: number;
	importedTransactionIds: string[];
	/**
	 * How many of the rows just written were immediately rewritten by the user's own categorization
	 * rules. Reported to the user on the import summary: the rules are wanted, but a category the
	 * application chose is a statement about their money that the file did not make.
	 */
	autoCategorizedRows: number;
	/**
	 * The bucket's denomination, which every row above was written in (#1454): the summary formats
	 * `importedDebitCents` and `importedCreditCents` in it, never in the application default.
	 */
	denomination: { currency: string; exponent: number };
}

/** How many rows are written before the other requests get their turn: about 60 ms of them. */
const ROWS_BETWEEN_TURNS = 25;

/**
 * Persists a parsed batch: per-transaction dedup + insert, then the batch's imported/duplicate
 * counters, then category rules over the newly inserted rows. Rows whose deduplicationKey already
 * exists for this user are silently skipped (counted as duplicates), matching the historical CSV
 * behavior.
 *
 * ## NOT ONE TRANSACTION, AND THAT IS A RECORDED DEVIATION RATHER THAN AN OVERSIGHT
 *
 * ASVS v5.0.0-2.3.3 asks that a business operation succeed in its entirety or roll back. This one
 * deliberately does not: `persistTransaction` catches a unique violation and carries on, and on
 * PostgreSQL a constraint violation aborts the enclosing transaction, so wrapping the loop would
 * turn ONE duplicate into a failed import (see `persistTransaction`'s own docstring). What stands
 * in for the rollback is disclosure: the batch's `importedRows` is read back from the ledger, never
 * from an accumulator a throw can discard (#660), and a failure leaves as an `ImportWriteError`
 * naming how many rows landed, so the screen can say so rather than claim nothing happened (#662).
 * The user's repair is the one `/imports` already offers: delete the import, then try again.
 *
 * ## WHAT IT LETS OUT
 *
 * `DeclaredCurrencyMismatchError` (before any row) or `ImportWriteError`, and nothing else. Every
 * other throw is wrapped, which is what lets the two routes translate a failure without a
 * catch-all of their own.
 */
export async function persistImportedTransactions(
	input: PersistImportedTransactionsInput
): Promise<PersistImportedTransactionsResult> {
	// Nothing is written before the loop, so a raw failure here is « nothing landed », known.
	let prepared: Awaited<ReturnType<typeof prepareWrite>>;
	try {
		prepared = await prepareWrite(input);
	} catch (caught) {
		if (caught instanceof ImportWriteError || caught instanceof DeclaredCurrencyMismatchError) {
			throw caught;
		}
		throw new ImportWriteError({ kind: 'failed', landedRows: 0 }, { cause: caught });
	}
	const { dedupeKeys, mirrorKeys, denomination, transactions, providerAccountId } = prepared;

	// A line paired with a transaction already stored is a duplicate like any other (#1183).
	let duplicateRows =
		(input.parseDuplicateRows ?? 0) + input.transactions.length - transactions.length;
	let mirrorRows = 0;
	let importedDebitCents = 0;
	let importedCreditCents = 0;
	const importedTransactionIds: string[] = [];
	const leftOutIds: string[] = [];

	// The loop's own failure is HELD rather than thrown, because the count below has to be written
	// whatever happened here. That write used to sit after the loop with nothing around it, so any
	// throw skipped it and left `importedRows` at its `@default(0)` over rows already in the ledger.
	let interrupted: { cause: unknown } | null = null;
	try {
		for (const [index, transaction] of transactions.entries()) {
			// better-sqlite3 answers without giving the thread back, so without this every other
			// request waits for the whole file: measured at 2.3 s for 1,000 rows (#1738).
			if (index % ROWS_BETWEEN_TURNS === 0) await new Promise((resolve) => setImmediate(resolve));
			const mirrorKey = transaction.directionAnswered ? mirrorKeys?.[index] : null;
			if (mirrorKey && (await storedKeyExists(input.userId, mirrorKey, input.replacesBatchId))) {
				// Counted with the duplicates too, so `/imports` keeps one consistent figure for rows
				// already present; `mirrorRows` is what the summary sentence names.
				mirrorRows += 1;
				duplicateRows += 1;
				continue;
			}
			const written = await persistTransaction(
				input.userId,
				transaction,
				input.accountId,
				input.importBatchId,
				input.source,
				denomination,
				dedupeKeys[index],
				mirrorKey
			);
			if (!written || 'deletionId' in written) {
				duplicateRows += 1;
				if (written) leftOutIds.push(written.deletionId);
				continue;
			}

			importedTransactionIds.push(written.id);
			if (transaction.metadata.type === 'expense')
				importedDebitCents += Math.abs(transaction.amountCents);
			if (transaction.metadata.type === 'income')
				importedCreditCents += Math.abs(transaction.amountCents);
		}
	} catch (caught) {
		interrupted = { cause: caught };
	}
	// The keys were built before the loop. Also after a failure: the rows that landed stay.
	if (providerAccountId) {
		try {
			await followProviderAccount(input.userId, input.accountId, providerAccountId);
		} catch (caught) {
			interrupted ??= { cause: caught };
		}
	}

	let importedRows: number;
	try {
		importedRows = await recordBatchCounts(input.userId, input.importBatchId, duplicateRows);
	} catch (caught) {
		// The ledger could not be read, so how much landed is UNKNOWN. The loop's own failure, when
		// there was one, is the cause worth keeping: it is why the database is being asked at all.
		throw new ImportWriteError(
			{ kind: 'failed', landedRows: null },
			{ cause: interrupted ? interrupted.cause : caught }
		);
	}
	if (interrupted) {
		throw new ImportWriteError({ kind: 'failed', landedRows: importedRows }, interrupted);
	}

	// The figure the import summary discloses. `applyCategoryRules` has always returned how many
	// rows it rewrote and the count was always dropped here, so the one screen that reports what an
	// import did to the user's money could not mention the part of it the user did not ask for.
	//
	// AFTER the count, so a failure here cannot cost the batch its count. Every row has landed by
	// now; what did not happen is the rules, and the sentence the routes show for this says the
	// import stopped with this many rows saved, which is true.
	let autoCategorizedRows: number;
	try {
		autoCategorizedRows = await applyCategoryRules(input.userId, {
			importBatchId: input.importBatchId
		});
	} catch (caught) {
		throw new ImportWriteError({ kind: 'failed', landedRows: importedRows }, { cause: caught });
	}

	return {
		importedRows,
		duplicateRows,
		mirrorRows,
		leftOutIds,
		importedDebitCents,
		importedCreditCents,
		importedTransactionIds,
		autoCategorizedRows,
		denomination
	};
}

/**
 * Everything the write step reads before its first write. It writes nothing.
 *
 * #596: both references are resolved with `userId` in the SAME where clause, and BEFORE the loop,
 * because the loop is where a foreign reference does its damage. An `importBatchId` only checked at
 * the final counter update would already have had rows filed under it: `Transaction.importBatchId`
 * is a foreign key, which proves the batch EXISTS and says nothing about whose it is.
 */
async function prepareWrite(input: PersistImportedTransactionsInput) {
	// Read ONCE, before the loop, and passed down: every row of an import lands in one bucket, and
	// a transaction is denominated by the bucket it lands in. `DEFAULT_DENOMINATION` here would
	// make every row of a non-euro bucket positively assert something false, which is exactly what
	// the migration goes out of its way to avoid for the rows that already exist.
	//
	// `providerAccountId` joins the read because the deduplication key needs it: a bank row keys on
	// the provider's per-account entry reference, scoped by that account.
	//
	// `findFirst` with `userId` rather than `findUniqueOrThrow` on the id (#596). The currency read
	// here denominates every row the import writes, so a bucket read from the wrong tenant would not
	// throw: it would silently denominate the rows in somebody else's currency.
	const bucket = await prisma.account.findFirst({
		where: { id: input.accountId, userId: input.userId },
		select: { currency: true, exponent: true, providerAccountId: true }
	});
	if (!bucket) throw new ImportWriteError({ kind: 'not-found' });

	// #600, a BACKSTOP and not the control. The control is the routes' own call, before anything is
	// written. This one sees only the rows it is handed, so it protects TRANSACTION ROWS, and only
	// from a writer whose rows carry `declaredCurrency`: it cannot see a declaration made on a row the
	// parse refused (the file-level `declaredCurrencies` can, and only the routes hold it).
	//
	// What it does NOT protect, stated rather than implied: by the time it runs, both routes have
	// created the batch, `/import` may have created a by-source bucket, and either route may have
	// counted a use of a column mapping (`/import/columns` may have saved one). The routes translate
	// the throw into the same sentence as their own refusal (`writeImport.ts`), so no caller reaching
	// it answers with a 500; the empty batch it leaves behind still says « 0 », which is true.
	const contradicted = declaredCurrencyRefusal(rowDeclarations(input.transactions), bucket);
	if (contradicted) throw new DeclaredCurrencyMismatchError(contradicted);

	// #1500. Each row says the exponent its integer was read at, and is stored at the bucket's, so
	// it is converted EXACTLY here or nothing is written: a JPY row (0) into a bucket stored at 2
	// before #1451 becomes ×100, and 1200.50 hundredths of a yen into a whole-yen bucket is refused
	// rather than rounded. Without this, a row stamped with the bucket's exponent would read 100
	// times too large or too small while the formatter showed it as right. Before any row, on every writer.
	const converted = toBucketExponent(input.transactions, bucket.exponent);
	if (!converted) throw new ImportWriteError({ kind: 'failed', landedRows: 0 });

	// The batch is the user's AND filed on the account being written to. The second clause is the
	// same claim one field over: rows landing in one account under a batch the history files under
	// another would make `/imports` describe an import that did not happen where it says.
	const batch = await prisma.importBatch.findFirst({
		where: { id: input.importBatchId, userId: input.userId, accountId: input.accountId },
		select: { id: true }
	});
	if (!batch) throw new ImportWriteError({ kind: 'not-found' });

	// Before the keys, so the ordinals are numbered over the rows being WRITTEN (#1183, #1808).
	const { transactions, takenKeyHashes } = await withoutStoredExportRows(
		input.userId,
		converted,
		bucket,
		input.accountId
	);

	// Every key for this batch, computed HERE rather than at parse time, and the reasons are in
	// `dedupeRecompute.ts`. The short version: the CSV path cannot know its `accountId` at parse
	// time because the bucket's source comes from the detected profile, and the ordinal has to be
	// handed out over the rows being WRITTEN or a row refused after its fingerprint was built
	// leaves a gap that a later recompute closes by re-keying a stored row.
	const keyContext = {
		accountId: input.accountId,
		source: input.source,
		currency: bucket.currency,
		exponent: bucket.exponent,
		providerAccountId: bucket.providerAccountId
	};
	const dedupeKeys = assignDedupeKeysForBatch(transactions, keyContext, takenKeyHashes);

	// THE MIRROR KEYS (#1207 C2c-S1, owner ruling 2026-11-06). Before the sign question existed, an
	// unsigned statement imported every row as income; re-imported and answered « Money out », each
	// row keys differently (the direction is in the key) and was stored a second time. So a row
	// whose direction came from the member's answer is also keyed as its mirror (amount negated,
	// type flipped), over the same batch so the ordinals agree, and a stored mirror skips it. Only
	// answered rows: a signed file's same-day refund of the same amount is a second real row.
	const mirrorKeys = transactions.some((transaction) => transaction.directionAnswered)
		? assignDedupeKeysForBatch(
				transactions.map((transaction) => ({
					...transaction,
					amountCents: -transaction.amountCents,
					metadata: {
						...transaction.metadata,
						type: transaction.metadata.type === 'expense' ? 'income' : 'expense'
					}
				})),
				keyContext
			)
		: null;

	// Narrowed EXPLICITLY, and not merely for tidiness. `persistTransaction` spreads this object
	// into `prisma.transaction.create`, so every field on it becomes a column name. Passing the
	// bucket row itself worked while the read was `{ currency, exponent }` and broke the moment
	// `providerAccountId` joined it for the key: Prisma rejects an unknown argument at run time,
	// the whole import dies, and neither `npm run check` nor a mocked suite can see it, because a
	// mock has no column list to disagree with. An e2e import found it.
	const denomination = { currency: bucket.currency, exponent: bucket.exponent };

	const { providerAccountId } = bucket;
	return { dedupeKeys, mirrorKeys, denomination, transactions, providerAccountId };
}

/**
 * Writes the batch's counters and returns the imported figure it wrote.
 *
 * `importedRows` is COUNTED FROM THE LEDGER, never taken from the loop (#660). An accumulator is
 * wrong by exactly the row that matters: one committed just before the connection was lost, whose
 * call never returned to be counted. The count is the one number that cannot disagree with what
 * `/imports` will offer to delete.
 *
 * `userId` in both where clauses (#596). `prepareWrite` already refused a foreign batch, so on the
 * update it is the same claim stated where the write is, not the only line holding it.
 */
async function recordBatchCounts(
	userId: string,
	importBatchId: string,
	duplicateRows: number
): Promise<number> {
	const importedRows = await prisma.transaction.count({ where: { userId, importBatchId } });
	await prisma.importBatch.updateMany({
		where: { id: importBatchId, userId },
		data: { importedRows, duplicateRows }
	});
	return importedRows;
}

/**
 * Whether the user already holds a row under this key, outside the batch being replaced. Matched on
 * the hash, as `persistTransaction`. The exclusion keeps rows with no batch: SQL's `<>` drops NULL.
 */
async function storedKeyExists(
	userId: string,
	dedupeKey: string,
	excludeBatchId?: string
): Promise<boolean> {
	const existing = await prisma.transaction.findFirst({
		where: {
			userId,
			dedupeKeyHash: computeDedupeKeyHash(dedupeKey),
			...(excludeBatchId
				? { OR: [{ importBatchId: null }, { importBatchId: { not: excludeBatchId } }] }
				: {})
		},
		select: { id: true }
	});
	return existing !== null;
}

/**
 * Returns the created transaction, null when the row is a duplicate, or the deletion that keeps it out.
 *
 * Must never run inside a `prisma.$transaction` of its caller's. It relies on catching a unique
 * violation and carrying on with the next row, and on PostgreSQL a constraint violation aborts the
 * enclosing transaction: every later statement would fail too, turning one duplicate into a failed
 * import. Every caller (`writeImport.ts` for both import routes, the bank-sync service) invokes
 * it outside one.
 */
async function persistTransaction(
	userId: string,
	transaction: ImportedTransaction,
	accountId: string,
	importBatchId: string,
	source: string,
	denomination: { currency: string; exponent: number },
	dedupeKey: string | null,
	mirrorKey?: string | null
): Promise<{ id: string } | { deletionId: string } | null> {
	if (dedupeKey) {
		// Matched on the hash, never on the raw key: the raw comparison is the database's
		// opinion, and on an accent-insensitive collation it treats two different transactions
		// as one. See server/import/dedupeKey.ts.
		const existing = await prisma.transaction.findFirst({
			where: { userId, dedupeKeyHash: computeDedupeKeyHash(dedupeKey) }
		});
		if (existing) return null;
		// After the stored row, never before: one deleted in between is then seen as deleted.
		// Deleted under the other answer on its amounts, it stays out like its siblings above do.
		const deletionId =
			(await findDeletion(userId, accountId, dedupeKey)) ??
			(mirrorKey ? await findDeletion(userId, accountId, mirrorKey) : null);
		if (deletionId) return { deletionId };
	}

	const category = await resolveCategoryByName(userId, transaction.category);

	const parts = await splitPartsOf(userId, transaction);

	const write = async (tx: TransactionClient) => {
		const { id } = await tx.transaction.create({
			data: {
				...denomination,
				userId,
				accountId,
				categoryId: category.id,
				importBatchId,
				date: new Date(`${transaction.date}T00:00:00.000Z`),
				label: transaction.label,
				amountCents: Math.abs(transaction.amountCents),
				type: transaction.metadata.type,
				source,
				notes: transaction.metadata.notes || null,
				bankOperationType: transaction.metadata.bankOperationType || null,
				natureManual: transaction.metadata.natureManual ?? null,
				...dedupeKeyUpdate(dedupeKey),
				metadataJson: JSON.stringify({
					reference: transaction.metadata.reference,
					banquePopulaireCategory: transaction.metadata.banquePopulaireCategory,
					subcategory: transaction.metadata.subcategory,
					revolutType: transaction.metadata.revolutType,
					revolutProduct: transaction.metadata.revolutProduct,
					revolutCurrency: transaction.metadata.revolutCurrency,
					revolutState: transaction.metadata.revolutState,
					revolutFeeCents: transaction.metadata.revolutFeeCents,
					revolutBalanceCents: transaction.metadata.revolutBalanceCents,
					csvFields: sanitizeMetadataCsvFields(transaction.metadata.csvFields ?? {})
				})
			}
		});
		if (parts) await writeSplitParts(tx, userId, id, parts);
		return id;
	};

	try {
		// Together or not at all (#1751): a transaction left without its parts is a duplicate for the
		// next import, which then never brings them. Under the member's lock: two files imported at once
		// block each other's rows on MariaDB.
		const id = await (parts
			? withMemberLock(userId, write, isTransientWriteConflict)
			: write(prisma));
		return { id };
	} catch (caught) {
		if (!isUniqueConstraintViolation(caught)) throw caught;

		// No dedupeKey means dedupeKeyHash is NULL, and a NULL never conflicts on
		// @@unique([userId, dedupeKeyHash]) on any of the three providers. So a conflict here is
		// a constraint this code did not anticipate, not a duplicate. Reporting it as one would
		// count a real transaction as already-imported and drop it without a word.
		if (!dedupeKey) throw caught;

		// The unique constraint now sits on `dedupeKeyHash`, so a conflict means another request
		// inserted the same fingerprint between the pre-check above and this insert: an ordinary
		// race, and the row really is a duplicate. That is the whole point of moving it there.
		// While the constraint was still on the raw key, the database's own equality could
		// disagree with the app's (an accent-insensitive collation, or an index covering only a
		// prefix of a long key), so this branch had to re-query before believing it.
		//
		// Outside the transaction above, which is rolled back: on PostgreSQL a violation ends it. What
		// this finds is therefore never the row this call wrote, so parts that fail are not taken for
		// a duplicate.
		//
		// The re-query stays anyway, because it is the difference between "a duplicate" and "some
		// other constraint we did not anticipate". Reporting the second as a duplicate would drop
		// a real transaction and say nothing, which is the exact failure this column exists to
		// prevent.
		const conflictingRow = await prisma.transaction.findFirst({
			where: { userId, dedupeKeyHash: computeDedupeKeyHash(dedupeKey) },
			select: { id: true }
		});
		if (conflictingRow) return null;

		throw caught;
	}
}

/**
 * Writes an imported répartition through `replaceSplitsWithin`, the single write path — never a
 * `createMany` against `TransactionSplit`.
 *
 * An import is one of the three usual bypass suspects (restore, import, migration) precisely
 * because it builds rows before any service is in view, and the invariant it would bypass is the
 * one that makes every per-category figure in the app add up.
 *
 * MAGNITUDES, not signed amounts. `persistTransaction` above stores `Math.abs(amountCents)` on the
 * parent and puts the direction in `type`, and `replaceSplits` requires each part to carry the
 * PARENT ROW's sign — so signed parts summing to a signed total would be refused on a stored
 * positive parent. The profile has already checked that every part shares the total's sign, which
 * is what makes Σ|part| = |total| the same statement as Σ part = total.
 *
 * A refusal here is not an expected state of an import: everything `replaceSplits` can refuse is
 * already refused by the profile, with a line number, before a row is inserted. So it throws rather
 * than returning quietly — the alternative is a transaction that imported "successfully" with its
 * répartition silently missing, which is the shape no counter in the summary would report.
 */
async function writeSplitParts(
	tx: TransactionClient,
	userId: string,
	transactionId: string,
	parts: readonly SplitInput[]
): Promise<void> {
	const result = await replaceSplitsWithin(tx, userId, transactionId, parts);
	if (!result.ok) {
		throw new Error(`imported répartition refused by replaceSplits: ${result.reason}`);
	}
}

/** The parts of an imported row, their categories found or created, or null when it has none. */
async function splitPartsOf(
	userId: string,
	{ splitParts }: ImportedTransaction
): Promise<SplitInput[] | null> {
	if (!splitParts?.length) return null;
	return Promise.all(
		splitParts.map(async (part) => ({
			categoryId: (await resolveCategoryByName(userId, part.category)).id,
			amountCents: Math.abs(part.amountCents)
		}))
	);
}

/**
 * The bound here USED to be a fixed, ten-item Banque Populaire label list, which dropped any
 * resolved name from any other profile before it reached the database (#466). The bound is now
 * whatever `buildCsvFields` already resolved for THIS file, each PROFILE's own scoped list
 * (`BANQUE_POPULAIRE_HEADERS`, `REVOLUT_METADATA_FIELDS`, or `resolvedRows.ts`'s four resolved
 * column names) rather than a second, fixed list that has to be kept in step with all of them by
 * hand. `anonymizeImportCell` still runs over every value unconditionally: the bound moved to the
 * KEY SET each caller already scopes, never lifted from the VALUE it applies to.
 */
function sanitizeMetadataCsvFields(csvFields: Record<string, string>): Record<string, string> {
	return Object.fromEntries(
		Object.entries(csvFields)
			.map(([field, value]) => [field, anonymizeImportCell(value)] as const)
			.filter(([, value]) => value !== '')
	);
}
