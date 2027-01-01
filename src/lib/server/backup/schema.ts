import { DEFAULT_UNUSUAL_PERCENT, UNUSUAL_PERCENTS } from '$lib/domain/alerts';
import { DESIGNATION_LAYERS } from '$lib/domain/designationLayer';
import { AMOUNT_SIGNS } from '$lib/domain/amountSign';
import { denominationOf } from '$lib/domain/currencies';
import { RULE_DIRECTIONS } from '$lib/domain/ruleConditions';
import { ANCHOR_CURRENCY, MAX_IMPORTED_MEMBER_RATES, parseRate } from '$lib/domain/exchangeRate';
import { z } from 'zod';
import { MAX_DRAWN_FONT_BYTES } from '$lib/pdf/drawnFont';
import { MAX_LOGO_BYTES, readPdfStyle } from '$lib/pdf/style';
import {
	isStorableIsoDate,
	isStorableMonth,
	isStorableYear,
	TRANSACTION_NATURES
} from '$lib/domain/transaction';
import { MAX_NOTE_LENGTH } from '$lib/domain/transactionNote';
import { CATEGORY_SET_BY } from '$lib/domain/categorySetBy';
import { parseBirthDate } from '$lib/domain/birthDate';
import { parsePersonName } from '$lib/domain/personName';
import { DEFAULT_CATEGORY_KEYS } from '$lib/domain/categories';
import { MAX_LOAN_RATE_PPM } from '$lib/domain/loan';
import { canHoldPlan } from '$lib/domain/payoffPlan';
import { MAX_NET_WORTH_BALANCE_MAJOR, NET_WORTH_ACCOUNT_TYPES } from '$lib/domain/netWorth';
import {
	MAX_POSITION_NAME_LENGTH,
	MAX_POSITIONS,
	parseDecimal,
	positionValueCents,
	QUANTITY,
	UNIT_PRICE
} from '$lib/domain/positions';
import { asPriceCode, isPriceCode, PRICE_SOURCES } from '$lib/domain/priceSources';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { TAG_COLOR_TOKENS, MAX_TAGS_PER_TRANSACTION } from '$lib/domain/tags';
import { RECEIPT_FORMATS, type ReceiptFormat } from '$lib/domain/receipts/file';
import { MAX_RECEIPT_BYTES, MAX_RECEIPTS_PER_MEMBER } from '$lib/domain/receipts/limits';
import { MAX_SPLITS_PER_TRANSACTION } from '$lib/domain/allocation';
import {
	MAX_IMPORTED_SCHEDULED_TRANSACTIONS,
	normalizeScheduleLabel
} from '$lib/domain/scheduledTransactions';
import {
	DEFAULT_DENOMINATION,
	isValidCurrencyCode,
	MAX_MANUAL_AMOUNT_MAJOR,
	maxMinorUnits
} from '$lib/domain/money';

const transactionKind = z.enum(['income', 'expense']);
const categorizationRuleKind = z.enum(['income', 'expense', 'any']);

/**
 * Strict Zod schemas to validate an imported backup file, BEFORE any DB write.
 * `.strict()` on each object: any undeclared field (passwordHash, real userId, role, ...)
 * is automatically rejected, even if present in the payload.
 */

/** Carried on the issue a date outside `STORABLE_YEARS` raises, so the route can say so. */
const DATE_OUT_OF_RANGE = 'date-out-of-range';

/**
 * Every date a backup carries lands in a `DateTime` column, so every one of them is held to
 * `STORABLE_YEARS` (#758), the same bound the import parser applies to a row: MariaDB reads a
 * year 0000 value back as 2000, PostgreSQL throws `22008` for it and reads year 10000 back as an
 * Invalid Date. The same principle as `MAX_PORTABLE_STRING` below: refuse, before any write, what
 * one supported engine cannot store faithfully.
 *
 * Judged on the UTC year, because that is what is stored. The second refinement answers `true` for
 * a string that is not a date at all, so an unparseable value raises ONE issue, the first one, and
 * is never described as a date out of range.
 */
export const isoDateString = z
	.string()
	.refine((value) => !Number.isNaN(Date.parse(value)), {
		message: 'date ISO invalide'
	})
	.refine(
		(value) => {
			const time = Date.parse(value);
			return Number.isNaN(time) || isStorableYear(new Date(time).getUTCFullYear());
		},
		{ message: 'année hors plage', params: { refusal: DATE_OUT_OF_RANGE } }
	);

/**
 * The top-level members of a backup that carry a date, in the file's order: the kinds of record a
 * range refusal can name. `storableDateColumns.spec.ts` walks the schema and fails when a date
 * field sits under a member missing here.
 */
export const RESTORE_DATE_KINDS = [
	'exportedAt',
	'profile',
	'accounts',
	'bankConnections',
	'importBatches',
	'transactions',
	'receipts',
	'categoryRules',
	'netWorthAccounts',
	'netWorthSnapshots',
	'savingsGoals',
	'recurringStreamActions',
	'scheduledTransactions',
	'memberRates',
	'deletedTransactions'
] as const;
export type RestoreDateKind = (typeof RESTORE_DATE_KINDS)[number];

export type RestoreRefusal =
	| { reason: 'date-out-of-range'; kinds: RestoreDateKind[] }
	| { reason: 'too-many'; kind: keyof typeof MAX_RESTORED }
	| { reason: 'unreadable' }
	| { reason: 'invalid' };

/** Marks the one refusal `parseBackupExport` makes itself, when the validator raised (#1608). */
const VALIDATOR_RAISED = 'validator-raised';

function refusalParam(issue: z.core.$ZodIssue): unknown {
	return issue.code === 'custom'
		? (issue.params as { refusal?: unknown } | undefined)?.refusal
		: undefined;
}

function isRangeIssue(issue: z.core.$ZodIssue): boolean {
	return refusalParam(issue) === DATE_OUT_OF_RANGE;
}

function isCountIssue(issue: z.core.$ZodIssue): boolean {
	return (
		issue.code === 'too_big' &&
		issue.path.length === 1 &&
		Object.hasOwn(MAX_RESTORED, issue.path[0])
	);
}

/**
 * Why a backup was refused, as the route needs it. Read off each issue's own `params`, never off
 * its message text, and over EVERY issue Zod collected:
 *
 * - every issue is a date outside the storable years: `date-out-of-range`, naming each kind of
 *   record at fault once, in the file's order. The owner of an export written before #758 (an
 *   install on SQLite stored such rows faithfully) can find and correct them.
 * - every issue is a kind of record past its count in `MAX_RESTORED`: `too-many`, naming the first.
 * - anything else, alone or beside one of those: `invalid`. A file with a date to correct AND
 *   another fault is not described by the date sentence, which would send its owner to fix one
 *   date and meet the refusal again.
 *
 * « Only fault » means only the SCHEMA's faults, which are all this function sees. A file that
 * passes the schema can still be refused afterwards by `restoreBackup`'s own checks
 * (`BackupImportError`, referential integrity and the like), so a file whose dates are corrected
 * is not promised to restore.
 */
export function restoreRefusal(error: z.ZodError): RestoreRefusal {
	if (error.issues.some((issue) => refusalParam(issue) === VALIDATOR_RAISED)) {
		return { reason: 'unreadable' };
	}
	const [tooMany] = error.issues;
	if (tooMany && error.issues.every(isCountIssue)) {
		return { reason: 'too-many', kind: tooMany.path[0] as keyof typeof MAX_RESTORED };
	}
	if (error.issues.length === 0 || !error.issues.every(isRangeIssue)) return { reason: 'invalid' };
	const atFault = new Set(error.issues.map((issue) => issue.path[0]));
	const kinds = RESTORE_DATE_KINDS.filter((kind) => atFault.has(kind));
	// A range issue under a member this list does not know is a schema this function has not been
	// told about; the generic sentence is the safe answer, and the spec above names the gap.
	if (kinds.length !== atFault.size) return { reason: 'invalid' };
	return { reason: 'date-out-of-range', kinds };
}

/**
 * The narrowest width any provider gives a `String` column that carries no native-type
 * override: MySQL's `varchar(191)`.
 *
 * Every bound above it used to make a restore's outcome depend on the engine — the same file
 * restored on SQLite and PostgreSQL and failed at the insert on MySQL alone. That is the exact
 * class of divergence the multi-database work exists to remove, so the validator now refuses
 * what the narrowest provider cannot store, before any write, with the same message everywhere.
 *
 * 191 rather than the much smaller value each column's write path enforces today (60 for a
 * manual category, 80 for a rule field or a budget category, 120 for a bucket or goal name):
 * those caps bound what this version of the app produces, not what a row written by an older
 * one holds, and rejecting a legal export to make a comment tidier is not worth it. 191 rejects
 * nothing MySQL would have accepted.
 *
 * Columns with a `@db.Text` or a wider `@db.VarChar(n)` in NATIVE_TYPE_OVERRIDES are not bound
 * by this and keep their own, larger, bounds.
 */
export const MAX_PORTABLE_STRING = 191;

/**
 * The two bounds on `RecurringStreamAction.anchorTransactionIds`, which are a pair and have to
 * be changed as one.
 *
 * The cell is a JSON array of transaction ids and it is the one column a restore *rewrites*: the
 * ids it holds are remapped to the ones this restore regenerated. A freshly generated cuid is 25
 * characters, so a remapped cell can be larger than the cell that was validated on the way in,
 * and nothing re-validates it before the insert. Bounding only the input therefore lets an
 * oversized cell be written, leave through an export that never runs this schema, and be rejected
 * on the way back in — the user is told their own export is corrupt.
 *
 * So the write path truncates to MAX_ANCHOR_IDS (see `restoreBackup`) and the two numbers satisfy
 *
 *     MAX_ANCHOR_IDS * 28 + 2 <= MAX_ANCHOR_CELL_CHARS
 *
 * where 28 = 25 (cuid) + 2 (quotes) + 1 (comma) per element, plus 2 for the brackets. A spec
 * asserts both the arithmetic and the property it stands for — that the cell actually written can
 * never exceed what this schema accepts.
 *
 * 250 rather than the "~52 for a weekly stream" this was first justified with, which bounded
 * neither the input nor the output. The real ceiling: an action's anchors are the whole
 * similar-amount occurrence group over the 12-month lookback, and the cadence test uses the
 * MEDIAN interval, so a group counts as weekly with a median of 5 days. That is about
 * 2 * 365 / 5 = 146 occurrences for an ordinary user with a frequent same-amount payment. 250
 * clears that with room, and truncation keeps the NEWEST ids (`.slice(-MAX_ANCHOR_IDS)`) because
 * dropping the oldest only weakens the action to label-based matching, which is what the fallback
 * exists for.
 */
export const MAX_ANCHOR_IDS = 250;
export const MAX_ANCHOR_CELL_CHARS = 7_500;

/**
 * Parses a `RecurringStreamAction.anchorTransactionIds` cell into a list of ids.
 *
 * Defensive on purpose: this schema only bounds the cell's length, so a hand-edited file can put
 * anything in it. Anything that is not a JSON array of non-empty strings yields an empty anchor
 * list, which costs the action nothing it cannot recover — matching falls back to the direction +
 * normalized label pair.
 *
 * Exported because every reader of this column must go through it. A bare `JSON.parse` on a
 * malformed cell throws, and this column is read on every dashboard page load, not just on a
 * restore. Lives here rather than in `import.ts` for exactly that reason: `import.ts` pulls in the
 * whole restore write path (prisma writes, category defaults, dedupe), and this schema module is
 * the one both the restore and the read path already import for the anchor-cell size constants
 * above.
 */
export function parseAnchorTransactionIds(serialized: string): string[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(serialized);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
}

/**
 * The two bounds on how many `RecurringStreamAction` rows exist, and the gap between them.
 *
 * `MAX_RECURRING_STREAM_ACTIONS` is what the WRITE path (`recordStreamAction`) refuses to exceed.
 * `MAX_IMPORTED_RECURRING_STREAM_ACTIONS` is what the IMPORT validator accepts, and it is
 * deliberately higher rather than equal.
 *
 * The write-path check is a count-then-insert inside one transaction, which bounds normal growth
 * but cannot be exact: under READ COMMITTED — PostgreSQL's and MySQL's default, and the only
 * isolation SQLite's single writer makes moot — two concurrent submits can both read a count below
 * the cap and both insert. The overshoot is small and self-limiting.
 *
 * If the validator's bound were the same number, that small overshoot would make the user's OWN
 * export unrestorable, which is precisely the failure the write cap was added to prevent — a hard
 * equality would convert a harmless race into permanent data loss on restore. The headroom absorbs
 * it. Twice the write cap is far beyond what any race can produce and still far below the point
 * where the per-row restore work this bound exists to limit becomes a problem.
 *
 * Only lower `MAX_IMPORTED_…` if `MAX_RECURRING_STREAM_ACTIONS` goes down with it.
 */
export const MAX_RECURRING_STREAM_ACTIONS = 500;
export const MAX_IMPORTED_RECURRING_STREAM_ACTIONS = MAX_RECURRING_STREAM_ACTIONS * 2;

const transactionNature = z.enum(TRANSACTION_NATURES);
const defaultCategoryKey = z.enum(DEFAULT_CATEGORY_KEYS);

/**
 * The denomination a money-bearing row carries: its ISO 4217 code and the power of ten that scales
 * its integer minor units.
 *
 * OPTIONAL, and only because a backup written before the columns existed has neither. Such a file
 * is exponent-2 euros BY CONSTRUCTION, since that is the only thing the schema could express at the
 * time, so the restore stamps it rather than guessing: see server/backup/import.ts. A transaction
 * is the exception: its account already named a currency, and the restore stamps that one (#1586).
 *
 * BOTH OR NEITHER, enforced below. An earlier version of this comment claimed `.strict()` already
 * did that. It does not: `.strict()` rejects UNKNOWN keys and says nothing about two optional ones
 * being independent. MEASURED before the check existed: a payload carrying `currency: 'JOD'` with
 * no `exponent` parsed successfully, and the restore then stamped it 2, so a row meaning 1.000 JOD
 * came back meaning 10.00 JOD. That is the exact ambiguity this whole pair exists to prevent, and
 * it would have been permitted by the contract 1.0 freezes.
 */
const CURRENCY_CODE_MESSAGE = 'must be a three-letter ISO 4217 code';

const denomination = {
	// The GRAMMAR, not just a length. An uploaded backup is untrusted input, and a currency code
	// that is not three uppercase letters makes `Intl.NumberFormat` raise a `RangeError` on every
	// screen that renders the row it lands on. Stored, that is a persistent failure the user cannot
	// repair through a UI that will not render. `min(1).max(10)` accepted all of it.
	currency: z.string().refine(isValidCurrencyCode, { message: CURRENCY_CODE_MESSAGE }).optional(),
	// Bounded rather than any integer: ISO 4217 uses 0, 2, 3 and 4, and an unbounded exponent in a
	// restored row is a scaling factor an uploaded file gets to choose.
	exponent: z.number().int().min(0).max(4).optional()
};

/**
 * Applies the both-or-neither rule to an entity that carries `denomination`.
 *
 * A file that names a currency on one of these rows was written by a version that had the exponent
 * column too, so it can and must carry both. Absent means "written before the columns existed",
 * which the restore stamps.
 */
function requireDenominationPair<T extends z.ZodTypeAny>(schema: T) {
	return schema.superRefine((parsed, context) => {
		// Narrowed inside rather than in the signature, so the wrapper keeps the schema's own
		// inferred output type. Typing the parameter instead widens every wrapped entity to these
		// two fields and takes the rest of the payload's types with it.
		const value = parsed as { currency?: string; exponent?: number };
		if ((value.currency === undefined) !== (value.exponent === undefined)) {
			context.addIssue({
				code: 'custom',
				path: [value.currency === undefined ? 'currency' : 'exponent'],
				message:
					'currency and exponent travel together: a currency with no exponent beside it does ' +
					'not say what its integer amounts mean'
			});
			return;
		}
		if (value.currency !== undefined) refuseUnlistedPair(value.currency, value.exponent, context);
	});
}

/** The exponent every row written before #1451 carries, whatever its code. */
const LEGACY_EXPONENT = 2;

/**
 * #1479: a restored pair is ACCEPTED if and only if it is one the ISO 4217 table returns
 * (`denominationOf`), OR its exponent is 2. Everything else is refused (`ZZZ` at 0, yen at 3,
 * euros at 3): rows no writer of the application has ever produced, which every screen would read
 * in a unit nothing else agrees on.
 *
 * WHY EXPONENT 2 IS KEPT, whatever the code (ruling of #1479's contradiction pass). The app itself
 * stores and still writes legacy pairs at 2 that the table gives another exponent, or does not
 * list: migration 20260821120000 stamped every existing row 2, `persist.ts` (`toBucketExponent`)
 * keeps writing into such a bucket at 2, and bank sync before #695 stored the bank's code as
 * received. `export.ts` copies pairs verbatim, so holding every pair to the table refused a
 * member's OWN export (`legacyDenomination.db-smoke.ts`). Exponent 2 is the only stamp any legacy
 * writer produced, so it is the only off-table exponent a genuine file can carry.
 *
 * An absent exponent is the restore's stamp (`DEFAULT_DENOMINATION`, 2), so it passes on the same
 * ground.
 */
function refuseUnlistedPair(
	currency: string,
	exponent: number | undefined,
	context: z.RefinementCtx
): void {
	const stamped = exponent ?? DEFAULT_DENOMINATION.exponent;
	if (stamped === LEGACY_EXPONENT || denominationOf(currency)?.exponent === stamped) return;
	context.addIssue({
		code: 'custom',
		path: ['exponent'],
		message:
			`${currency} at exponent ${stamped} is neither its ISO 4217 minor unit nor the legacy ` +
			`stamp ${LEGACY_EXPONENT}`
	});
}

const DAY_MS = 86_400_000;

/** What `server/accounts/reconciliation.ts` writes, and so all a file may state (#187). */
function isWholeStatement(account: {
	openingDate?: string | null;
	openingBalanceCents?: number | null;
	statementDate?: string | null;
	statementBalanceCents?: number | null;
}): boolean {
	const { openingDate, openingBalanceCents, statementDate, statementBalanceCents } = account;
	const fields = [openingDate, openingBalanceCents, statementDate, statementBalanceCents];
	if (fields.every((field) => field == null)) return true;
	if (openingDate == null || statementDate == null || fields.some((field) => field == null))
		return false;
	const opening = Date.parse(openingDate);
	const statement = Date.parse(statementDate);
	return (
		opening % DAY_MS === 0 &&
		statement % DAY_MS === 0 &&
		opening <= statement + DAY_MS &&
		statement <= Date.now()
	);
}

const backupAccountSchema = z
	.object({
		// Hashed for each name it collides with. No column stores a longer id.
		id: z.string().min(1).max(MAX_PORTABLE_STRING),
		name: z.string().min(1).max(200),
		// A currency field and an EXPONENT field arrive in the same change, never currency alone: a
		// row restored under a non-euro currency with no exponent beside it is ambiguous forever.
		// The rule and its reasoning are on `Account.currency` in prisma/schema.prisma; this is the
		// second declaration site and moves with it. This comment used to say every `amountCents`
		// and `balanceCents` below was exponent-2 by assumption and recorded nothing about it; the
		// change that added `denomination` to those entities is the change that corrected it.
		currency: z.string().refine(isValidCurrencyCode, { message: CURRENCY_CODE_MESSAGE }),
		// NOT subject to the both-or-neither rule the five money-bearing entities carry, and this is
		// the one place the rule cannot apply: `currency` here PREDATES the exponent column, so it is
		// required while `exponent` is optional, and "currency present, exponent absent" is the shape
		// of every backup ever exported before this change. Refusing it would make them all
		// unrestorable.
		//
		// A pre-change file restores at the stamp 2 whatever its code: that is what every row of
		// the time carried, and `refuseUnlistedPair` (#1479) keeps 2 as the legacy stamp for that
		// reason.
		exponent: denomination.exponent,
		source: z.string().min(1).max(MAX_PORTABLE_STRING),
		// Absent from exports predating this link: treated as null (no net worth account
		// connected) rather than required, so an older backup file still restores.
		netWorthAccountId: z.string().min(1).nullable().optional(),
		// Absent from exports predating bank connections: same treatment.
		bankConnectionId: z.string().min(1).nullable().optional(),
		// Provider-side account uid of a bank-sync bucket (opaque, non-sensitive).
		//
		// The one bound deliberately left above MAX_PORTABLE_STRING, and the only remaining
		// entry in schemaGenerator.ts's gap list. Unlike every other column there, nothing in
		// the app decides its length: `syncBankConnection()` writes the uid the bank's API
		// returned, uncapped. Narrowing this to 191 would reject a SQLite or PostgreSQL
		// install's own export if its bank ever returned a longer uid — trading a divergence
		// for a data-loss path. Closing it properly means capping the write and giving the
		// column a `@db.VarChar(n)`, which is a schema decision, not a bounds edit.
		providerAccountId: z.string().min(1).max(500).nullable().optional(),
		// Provider-side cash account type of a bank-sync bucket (opaque, non-sensitive
		// metadata — feeds a net worth account type suggestion, never authoritative).
		providerCashAccountType: z.string().min(1).max(100).nullable().optional(),
		// A fact about the past, restored as written (#1176). Absent from exports before 1.3.1,
		// which restore the account as active, as every restore did until then.
		archivedAt: isoDateString.nullable().optional(),
		// The starting balance and the last statement (#187). Absent from exports before 1.6: an
		// account with no statement. The bank's own last balance is not carried, like the rest of a
		// connection's sync state.
		openingDate: isoDateString.nullable().optional(),
		openingBalanceCents: z.number().int().nullable().optional(),
		statementDate: isoDateString.nullable().optional(),
		statementBalanceCents: z.number().int().nullable().optional()
		// NO `institution`: every writer derives it from `source`, so the restore recomputes it
		// with `institutionForSource`, except on a bucket still under the machine name, which it
		// leaves to the boot backfill, and a file cannot state one (#1176). Carrying it would leave
		// every file written before this change restoring a null, which the boot backfill reads as
		// « not named yet » and renames the account to the bank's name.
		//
		// NO `discriminant`, and its absence is a decision rather than an omission. See
		// backupImportSourceSignatureSchema below for the whole of it: the export is plaintext
		// JSON, and four characters from the end of an IBAN identify a holder's account in a list
		// of that holder's accounts. `.strict()` is what makes this an interdict in both
		// directions: no export writes one, and no hand-edited file can smuggle one back in.
	})
	.strict()
	.superRefine((account, context) => {
		refuseUnlistedPair(account.currency, account.exponent, context);
		if (!isWholeStatement(account)) {
			context.addIssue({
				code: 'custom',
				path: ['statementDate'],
				message:
					'a statement is its four fields together, on whole UTC days, starting no later than the ' +
					'day after it'
			});
		}
	});

/**
 * Non-sensitive connection metadata ONLY. `credentialsEncrypted` and `providerSessionId`
 * are deliberately absent — `.strict()` rejects a hand-edited backup that smuggles them
 * in — so a restored connection can never come back functional with imported secrets.
 */
const backupBankConnectionSchema = z
	.object({
		id: z.string().min(1),
		provider: z.string().min(1).max(MAX_PORTABLE_STRING),
		status: z.enum(['active', 'expired', 'revoked', 'error']),
		// Display metadata (bank name/country) — absent from older exports.
		aspspName: z.string().max(200).nullable().optional(),
		aspspCountry: z.string().max(10).nullable().optional(),
		consentExpiresAt: isoDateString.nullable(),
		lastSyncAt: isoDateString.nullable(),
		// The fetch cursor (#763). Absent from exports predating it, which restore with no cursor:
		// see the restore in import.ts for why `lastSyncAt` is not used in its place.
		lastCompleteSyncAt: isoDateString.nullable().optional()
	})
	.strict();

const backupCategorySchema = z
	.object({
		id: z.string().min(1),
		name: z.string().min(1).max(MAX_PORTABLE_STRING),
		// ACCEPTED AND IGNORED since #162, and it must stay that way. Nothing emits it and
		// nothing reads it, but every backup written before that chantier carries it, and this
		// object is `.strict()`: removing the field would turn an unrecognised key into a hard
		// rejection and make every installed user's existing file un-restorable. It is
		// `.optional()`, so a file written today validates too. Same constraint as
		// `categorizationRules`, for the same reason.
		//
		// Left constrained to the real enum rather than loosened to `z.unknown()`: a payload
		// carrying a forged key is still a malformed payload, and refusing it costs nothing now
		// that no code path can act on the value either way.
		defaultKey: defaultCategoryKey.nullable().optional()
	})
	.strict();

const tagColorToken = z.enum(TAG_COLOR_TOKENS);

const backupTagSchema = z
	.object({
		id: z.string().min(1),
		name: z.string().min(1).max(MAX_PORTABLE_STRING),
		// A closed set, so a hand-edited file cannot store an off-palette or inaccessible colour
		// any more than the write path can. The validator is the only thing standing between a
		// crafted file and a colour the contrast gate never checked.
		colorToken: tagColorToken
	})
	.strict();

// No id of its own: TransactionTag has a composite primary key, so the payload is two foreign
// keys and the restore remaps both. Nothing references a pair.
const backupTransactionTagSchema = z
	.object({
		transactionId: z.string().min(1),
		tagId: z.string().min(1)
	})
	.strict();

// One line of a transaction's category allocation. Carries its own id, unlike TransactionTag:
// the same category may legitimately appear twice in one répartition, so there is no natural
// composite key and the restore remaps the id like every other table's.
//
// `amountCents` is deliberately unbounded here beyond being an integer. The invariant that gives
// it meaning is `sum of parts === parent.amountCents`, which no per-field validator can express —
// it is checked against the parent row, on the way in, in assertReferentialIntegrity.
const backupTransactionSplitSchema = z
	.object({
		id: z.string().min(1),
		transactionId: z.string().min(1),
		categoryId: z.string().min(1),
		amountCents: z.number().int(),
		position: z.number().int().min(0),
		// MAX_PORTABLE_STRING, not the write path's 80: this bound exists so a value MySQL cannot
		// store is refused by the validator on every engine, and it must still accept what an
		// older build legally wrote. Rejecting a legal export is worse than a looser bound.
		note: z.string().max(MAX_PORTABLE_STRING).nullable().default(null)
	})
	.strict();

/**
 * A receipt's record (#1459), without its bytes: those travel beside this file in the archive, and
 * the hash is what lets the member's own archive give each one back. The size and the format are
 * the file's word until then; the bytes themselves decide them when they arrive.
 *
 * `transactionId` is null for one that waits for its transaction (#1759), and only such a receipt
 * carries `createdAt`, the day its member goes by: a file without any stays readable by 1.6.
 */
const backupReceiptSchema = z
	.object({
		id: z.string().min(1),
		transactionId: z.string().min(1).nullable(),
		createdAt: isoDateString.optional(),
		fileName: z.string().min(1).max(MAX_PORTABLE_STRING),
		format: z.enum(Object.keys(RECEIPT_FORMATS) as [ReceiptFormat, ...ReceiptFormat[]]),
		sizeBytes: z.number().int().min(1).max(MAX_RECEIPT_BYTES),
		sha256: z.string().regex(/^[0-9a-f]{64}$/)
	})
	.strict();

/**
 * A remembered column mapping.
 *
 * `.strict()` and per-field bounds like every other entry here, but the SHAPE check is not what
 * makes this safe: `assertReferentialIntegrity` runs `validateColumnMapping`, the same predicate
 * the form path runs, over every entry. A schema can say a field is a string of at most 120
 * characters; only the validator can say that the category column is not also the label column,
 * and that is the rule whose violation creates one category per merchant on every later import.
 */
const backupColumnMappingSchema = z
	.object({
		fingerprint: z.string().length(64),
		matchBy: z.enum(['name', 'position']),
		dateColumn: z.string().max(120).nullable(),
		labelColumn: z.string().max(120).nullable(),
		amountColumn: z.string().max(120).nullable(),
		categoryColumn: z.string().max(120).nullable(),
		dateIndex: z.number().int().nullable(),
		labelIndex: z.number().int().nullable(),
		amountIndex: z.number().int().nullable(),
		categoryIndex: z.number().int().nullable(),
		columnCount: z.number().int(),
		useCount: z.number().int(),
		// #1207. Optional, so a backup written before 1.4 still restores; the closed list is the
		// allow list, and `producibleLayers` then drops any value the save path cannot produce.
		dateLayer: z.enum(DESIGNATION_LAYERS).nullable().optional(),
		labelLayer: z.enum(DESIGNATION_LAYERS).nullable().optional(),
		amountLayer: z.enum(DESIGNATION_LAYERS).nullable().optional(),
		categoryLayer: z.enum(DESIGNATION_LAYERS).nullable().optional(),
		// #1294, the kept sign answer and the account it was given for (this file's own account id,
		// remapped by the restore). Optional, so a backup written before it still restores; the closed
		// pair is the allow list (ASVS v5.0.0-2.2.1), and the two come together or not at all.
		amountSign: z.enum(AMOUNT_SIGNS).nullable().optional(),
		amountSignAccountId: z.string().min(1).max(200).nullable().optional()
	})
	.strict()
	.refine(
		(mapping) =>
			((mapping.amountSign ?? null) === null) === ((mapping.amountSignAccountId ?? null) === null),
		{
			message: 'amountSign and amountSignAccountId come together'
		}
	);

/**
 * The RETIRED import memory: "a file with THIS header shape belongs in THAT account".
 *
 * READ AND DISCARDED since #599. The memory is now keyed on the file's own account identifier
 * (`RememberedAccount`), under a key derived from this instance's secret, and is not carried by a
 * backup at all: on another instance the key would never match, and its fragment is the data class
 * the text below keeps out of a plaintext file. The export writes this array empty, and a restore
 * validates it (so a hand-edited file still cannot smuggle a `discriminant` in) and then ignores
 * it. Kept in the schema because the export object is `.strict()`: dropping the key would refuse
 * every backup written since #480 as malformed. What follows is the ruling this shape was built
 * on (#468), kept because it is why the rows never carried a fragment.
 *
 * ONLY THE ROWS THAT CARRY NO ACCOUNT IDENTIFIER FRAGMENT TRAVEL, and the field that would carry
 * one is absent from this object rather than present and nulled. `Account.discriminant` and
 * `ImportSourceSignature.discriminant` hold at most four characters from the END of an IBAN or
 * account number; among one holder's own accounts that is precisely the attribute that identifies
 * them. ASVS 5.0.0 14.1.1 carries the data class.
 *
 * MEASURED, not preferred: there is no encryption of any kind under server/backup/. No cipher, no
 * passphrase, no key derivation. The export is plaintext JSON the user downloads and stores where
 * they like, so a fragment written into it has left every control this application has.
 *
 * THE MIDDLE OPTION IS UNSAFE AND IS NAMED HERE SO IT IS NOT REACHED FOR AGAIN: exporting every
 * signature with its `discriminant` nulled out, keeping the whole memory and none of the
 * fragments. Two rows of one user that share a fingerprint and tell two accounts apart by their
 * fragment collapse onto one key. Restored, they either violate
 * @@unique([userId, fingerprint, discriminant]) mid-transaction, which on PostgreSQL aborts the
 * enclosing transaction and takes the whole restore with it, or they land as two rows a later read
 * cannot choose between and the memory answers with an ARBITRARY account. A wrong answer replayed
 * for ever, manufactured by the backup. The reason lives two models away from the code that would
 * do it, which is why it is written down rather than left to be rediscovered.
 *
 * The cost of the filter is stated on `docs/reference/backup-restore.md`, because it is charged to
 * the user: an account whose memory carried a fragment asks again on its first statement after a
 * restore. An account that never had one keeps its memory, which is what this filter buys over
 * excluding the table outright.
 */
const backupImportSourceSignatureSchema = z
	.object({
		// The full 64 character SHA-256 of a header row, never truncated (see
		// import/mapping/fingerprint.ts). Derived from a bank's PUBLIC column names, so it
		// identifies a file SHAPE and not a person.
		fingerprint: z.string().length(64),
		accountId: z.string().min(1),
		useCount: z.number().int().min(0)
		// No `id`, for ColumnMapping's reason verbatim: nothing references a signature, so it
		// restores as a fresh row. No `lastUsedAt` either, for the other half of that reason: a
		// timestamp is not portable state worth carrying across a restore.
		//
		// No `discriminant`. `.strict()` makes that an interdict in both directions: the export
		// cannot write one and a hand-edited file cannot smuggle one in.
	})
	.strict();

const backupImportBatchSchema = z
	.object({
		id: z.string().min(1),
		source: z.string().min(1).max(MAX_PORTABLE_STRING),
		fileName: z.string().max(500).nullable(),
		profile: z.string().min(1).max(MAX_PORTABLE_STRING),
		rowCount: z.number().int(),
		importedRows: z.number().int(),
		duplicateRows: z.number().int(),
		invalidRows: z.number().int(),
		periodStart: isoDateString.nullable(),
		periodEnd: isoDateString.nullable()
	})
	.strict();

const backupTransactionSchema = requireDenominationPair(
	z
		.object({
			...denomination,
			id: z.string().min(1),
			accountId: z.string().min(1),
			categoryId: z.string().min(1),
			importBatchId: z.string().min(1).nullable(),
			date: isoDateString,
			label: z.string().min(1).max(2000),
			amountCents: z.number().int(),
			type: transactionKind.nullable(),
			source: z.string().min(1).max(MAX_PORTABLE_STRING),
			notes: z.string().max(10_000).nullable(),
			// Optional so a file written before the column parses.
			memberNote: z.string().max(MAX_NOTE_LENGTH).nullable().optional(),
			bankOperationType: z.string().max(500).nullable(),
			manualCategory: z.string().max(MAX_PORTABLE_STRING).nullable(),
			// Optional so a file written before #1013 parses, and reads unknown. A closed list: the
			// file is a claim, and only an author this version can write is accepted.
			manualCategorySource: z.enum(CATEGORY_SET_BY).nullable().optional(),
			natureManual: transactionNature.nullable(),
			dedupeKey: z.string().max(500).nullable(),
			metadataJson: z.string().max(100_000).nullable(),
			// Optional so a file written before #1189 still parses. The value is a claim from the
			// file, checked by `assertReferentialIntegrity` like every other writer of the link.
			transferPairId: z.string().min(1).max(MAX_PORTABLE_STRING).nullable().optional()
		})
		.strict()
).superRefine((transaction, context) => {
	// An author with no pin is a combination no writer produces (ASVS v5.0.0-2.2.3): refused, not
	// dropped, so a file that says it is read as saying it.
	// The restore's own test for « no pin » (import.ts), not a stricter one: a whitespace pin a
	// restored rule wrote is still a pin, and refusing it would refuse the member's own export.
	if (transaction.manualCategorySource == null || transaction.manualCategory) return;
	context.addIssue({
		code: 'custom',
		path: ['manualCategorySource'],
		message: 'an author is recorded only for a transaction that carries a manual category'
	});
});

const backupMonthlyBudgetSchema = requireDenominationPair(
	z
		.object({
			...denomination,
			id: z.string().min(1),
			categoryName: z.string().min(1).max(MAX_PORTABLE_STRING),
			amountCents: z.number().int(),
			// #1456. Optional, so a file written before the column restores with the box off.
			// The same storable-year bound as every date the restore accepts: a year-0 start
			// becomes a range bound PostgreSQL refuses.
			carryFromMonth: z.string().refine(isStorableMonth).nullish()
		})
		.strict()
);

const backupCategoryRuleSchema = z
	.object({
		id: z.string().min(1),
		name: z.string().min(1).max(MAX_PORTABLE_STRING),
		matchText: z.string().min(1).max(500),
		targetCategory: z.string().min(1).max(MAX_PORTABLE_STRING),
		targetNature: transactionNature.nullable(),
		// The three below are DEFAULTED, not required, so a file written before #1173 restores
		// exactly as it did: a literal rule, custom, at the time of the restore.
		isRegex: z.boolean().default(false),
		enabled: z.boolean(),
		// Bounded like a catalog key (default-rules/catalog.ts). The restore keeps it only for a
		// row still equal to this version's pack entry: see restoreBackup.
		defaultRuleKey: z.string().min(1).max(60).nullable().default(null),
		// The rule priority, with the id as tie-break (rules.ts). Optional, not defaulted: an
		// absent one is left to the database's own default.
		createdAt: isoDateString.optional(),
		// #1457, all defaulted to « no condition », so a file written before restores as it did.
		accountId: z.string().min(1).nullable().default(null),
		direction: z.enum(RULE_DIRECTIONS).nullable().default(null),
		amountMinMinor: z
			.number()
			.int()
			.positive()
			.max(Number.MAX_SAFE_INTEGER)
			.nullable()
			.default(null),
		amountMaxMinor: z
			.number()
			.int()
			.positive()
			.max(Number.MAX_SAFE_INTEGER)
			.nullable()
			.default(null),
		amountCurrency: z
			.string()
			.refine(isValidCurrencyCode, { message: CURRENCY_CODE_MESSAGE })
			.nullable()
			.default(null),
		amountExponent: z.number().int().min(0).max(4).nullable().default(null),
		// Counted first: read first, a list of any length would bring one fault per entry.
		tagIds: z
			.unknown()
			.refine((ids) => !Array.isArray(ids) || ids.length <= MAX_TAGS_PER_TRANSACTION)
			.pipe(z.array(z.string().min(1)))
			.default([])
	})
	.strict()
	.superRefine((rule, context) => {
		// The bounds mean something only beside their pair, and the pair only beside a bound: the
		// same both-or-neither rule as every money row, plus the order the form enforces.
		const bounded = rule.amountMinMinor !== null || rule.amountMaxMinor !== null;
		const paired = rule.amountCurrency !== null && rule.amountExponent !== null;
		const pairEmpty = rule.amountCurrency === null && rule.amountExponent === null;
		if (bounded ? !paired : !pairEmpty) {
			context.addIssue({
				code: 'custom',
				path: ['amountCurrency'],
				message: 'amount bounds and their currency and exponent travel together'
			});
			return;
		}
		if (
			rule.amountMinMinor !== null &&
			rule.amountMaxMinor !== null &&
			rule.amountMinMinor > rule.amountMaxMinor
		) {
			context.addIssue({
				code: 'custom',
				path: ['amountMinMinor'],
				message: 'amountMinMinor is above amountMaxMinor'
			});
		}
		if (paired) refuseUnlistedPair(rule.amountCurrency!, rule.amountExponent!, context);
	});

const backupCategorizationRuleSchema = z
	.object({
		id: z.string().min(1),
		pattern: z.string().min(1).max(500),
		targetCategory: z.string().min(1).max(MAX_PORTABLE_STRING),
		type: categorizationRuleKind.nullable(),
		active: z.boolean()
	})
	.strict();

const backupCategoryNatureMappingSchema = z
	.object({
		id: z.string().min(1),
		categoryName: z.string().min(1).max(MAX_PORTABLE_STRING),
		nature: transactionNature
	})
	.strict();

const netWorthAccountType = z.enum(NET_WORTH_ACCOUNT_TYPES);

const backupPositionSchema = z
	.object({
		name: z.string().trim().min(1).max(MAX_POSITION_NAME_LENGTH),
		quantity: z.string().refine((text) => parseDecimal(text, QUANTITY) === text),
		price: z.string().refine((text) => parseDecimal(text, UNIT_PRICE) === text),
		pricedOn: z.string().refine(isStorableIsoDate),
		paidCents: z.number().int().min(0).nullable(),
		// Both or neither: the price as typed, in another currency than the account's.
		quotedPrice: z
			.string()
			.refine((text) => parseDecimal(text, UNIT_PRICE) === text)
			.optional(),
		quotedCurrency: z
			.string()
			.refine((code) => denominationOf(code) !== null)
			.optional(),
		// Both or neither: where the price is read from (#1955).
		priceSource: z.enum(PRICE_SOURCES).optional(),
		priceCode: z.string().refine(isPriceCode).transform(asPriceCode).optional()
	})
	.strict()
	.refine(
		({ quotedPrice, quotedCurrency }) =>
			(quotedPrice === undefined) === (quotedCurrency === undefined),
		{ message: 'A price in another currency comes with that currency.' }
	)
	.refine(
		({ priceSource, priceCode }) => (priceSource === undefined) === (priceCode === undefined),
		{ message: 'A code comes with the source it is asked from.' }
	);

const backupNetWorthAccountSchema = requireDenominationPair(
	z
		.object({
			...denomination,
			id: z.string().min(1),
			name: z.string().min(1).max(MAX_PORTABLE_STRING),
			type: netWorthAccountType,
			balanceCents: z.number().int(),
			deletedAt: isoDateString.nullable(),
			// Both or neither (#1460): an account without positions is one balance.
			cashCents: z.number().int().optional(),
			positions: z.array(backupPositionSchema).min(1).max(MAX_POSITIONS).optional()
		})
		.strict()
)
	// On a closed account or one of another type too: an older version leaves its positions there.
	.refine(({ cashCents, positions }) => (cashCents === undefined) === (positions === undefined), {
		message: 'Positions come with the cash beside them.'
	})
	.refine(
		({ positions = [], currency = DEFAULT_DENOMINATION.currency }) =>
			positions.every(({ quotedCurrency }) => quotedCurrency !== currency),
		{ message: "A price in the account's currency is not beside itself." }
	)
	.refine(
		({ positions = [] }) =>
			new Set(positions.map(({ name }) => computeNameKey(name))).size === positions.length,
		{ message: 'Two positions of one account have two names.' }
	)
	.refine(
		({ cashCents = 0, positions = [], currency, exponent }) => {
			// Zod comes here after a field was refused: nothing is worked out from one that was.
			if (exponent !== undefined && ![0, 1, 2, 3, 4].includes(exponent)) return false;
			const unit = {
				currency: currency ?? DEFAULT_DENOMINATION.currency,
				exponent: exponent ?? DEFAULT_DENOMINATION.exponent
			};
			const max = maxMinorUnits(MAX_NET_WORTH_BALANCE_MAJOR, unit);
			return (
				Math.abs(cashCents) <= max &&
				positions.every(
					(position) =>
						(position.paidCents ?? 0) <= max &&
						(parseDecimal(position.quantity, QUANTITY) !== position.quantity ||
							parseDecimal(position.price, UNIT_PRICE) !== position.price ||
							positionValueCents(position, unit) !== null)
				)
			);
		},
		{ message: 'A position is no larger than a balance.' }
	);

const backupNetWorthSnapshotSchema = requireDenominationPair(
	z
		.object({
			...denomination,
			id: z.string().min(1),
			accountId: z.string().min(1),
			type: netWorthAccountType,
			balanceCents: z.number().int(),
			capturedAt: isoDateString,
			// Optional: a file from before #191 has none.
			loanPaymentCents: z.number().int().positive().nullable().optional(),
			loanRatePpm: z.number().int().min(0).max(MAX_LOAN_RATE_PPM).nullable().optional(),
			loanFirstDueDate: z.string().refine(isStorableIsoDate).nullable().optional()
		})
		.strict()
)
	.refine(
		({ type, loanPaymentCents, loanRatePpm, loanFirstDueDate }) => {
			if (loanPaymentCents == null || loanRatePpm == null) {
				return loanPaymentCents == null && loanRatePpm == null && loanFirstDueDate == null;
			}
			return loanFirstDueDate == null ? canHoldPlan(type) : type === 'debt';
		},
		{ message: 'A repayment has a payment and a rate, and a loan its due date, on a debt.' }
	)
	.refine(
		({ loanPaymentCents, currency, exponent }) =>
			(loanPaymentCents ?? 0) <=
			maxMinorUnits(MAX_NET_WORTH_BALANCE_MAJOR, {
				currency: currency ?? DEFAULT_DENOMINATION.currency,
				exponent: exponent ?? DEFAULT_DENOMINATION.exponent
			}),
		{ message: 'A loan payment is no larger than a balance.' }
	);

const backupSavingsGoalSchema = requireDenominationPair(
	z
		.object({
			...denomination,
			id: z.string().min(1),
			name: z.string().min(1).max(MAX_PORTABLE_STRING),
			targetAmountCents: z.number().int(),
			netWorthAccountId: z.string().min(1).nullable(),
			currentAmountCents: z.number().int(),
			startingBalanceCents: z.number().int(),
			targetDate: isoDateString.nullable(),
			reachedAt: isoDateString.nullable(),
			reachedBannerDismissedAt: isoDateString.nullable()
		})
		.strict()
);

/** A declared schedule (#189). Its closed lists are the write path's own; see `scheduled/service.ts`. */
const backupScheduledTransactionSchema = requireDenominationPair(
	z
		.object({
			...denomination,
			id: z.string().min(1),
			// The form's own rule: a reader shows the label as stored, so the file may not carry in
			// what the form refuses.
			label: z.string().refine((label) => normalizeScheduleLabel(label) === label),
			direction: z.enum(['income', 'expense']),
			amountCents: z.number().int().positive(),
			cadence: z.enum(['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly']),
			firstDate: isoDateString,
			// Restored verbatim: it is the declaration day, before which no date reads overdue.
			createdAt: isoDateString
		})
		.strict()
		.refine(
			(row) =>
				row.amountCents <=
				maxMinorUnits(MAX_MANUAL_AMOUNT_MAJOR, {
					currency: row.currency ?? DEFAULT_DENOMINATION.currency,
					exponent: row.exponent ?? DEFAULT_DENOMINATION.exponent
				}),
			{ path: ['amountCents'] }
		)
);

/** A name as `saveProfile` stores it: what it would refuse or write otherwise is refused here. */
const storedPersonName = z.string().refine((name) => parsePersonName(name) === name);

/** A date of birth as `saveProfile` stores it: midnight UTC of a day that has come. */
const isBirthDate = (value: string) => {
	const day = parseBirthDate(value.slice(0, 10), new Date());
	return !!day && day.toISOString() === value;
};

/** A code the ISO 4217 table lists, spelled as `denominationOf` stores it (upper case). */
const listedCurrencyCode = z.string().refine((code) => denominationOf(code)?.currency === code);

/**
 * A rate the member typed (#1452). Each field is held to the rule its writer holds it to
 * (`memberRates.ts`): an ISO 4217 code other than the euro, a storable day at UTC midnight, the
 * rate grammar. A file is a claim, so a rate the form would refuse is refused here.
 */
const backupMemberRateSchema = z
	.object({
		currency: listedCurrencyCode.refine((code) => code !== ANCHOR_CURRENCY),
		date: isoDateString,
		rate: z.string().refine((rate) => parseRate(rate) !== null)
	})
	.strict()
	// The form's own check: a calendar day (a time of day would make a second row for one date), no
	// later than today (a later one would silently take over on that day). A date `isoDateString`
	// already refused answers true here, so the restore names the kind of record at fault.
	.refine(({ date }) => {
		const time = Date.parse(date);
		if (Number.isNaN(time) || !isStorableYear(new Date(time).getUTCFullYear())) return true;
		return (
			date.endsWith('T00:00:00.000Z') && isStorableIsoDate(date.slice(0, 10)) && time <= Date.now()
		);
	});

/**
 * The alerts the member chose (#1458), each threshold held to the bound its form holds it to
 * (`saveAlertSettings`) and in a pair the ISO 4217 table lists, the only kind the form writes.
 */
const backupAlertSettingsSchema = z
	.object({
		consentExpiry: z.boolean(),
		weeklyDigest: z.boolean(),
		budgetLimit: z.boolean(),
		largeChargeCents: z.number().int().positive().nullable(),
		lowBalanceCents: z.number().int().nullable(),
		// Absent from a file written before #1739.
		unusualPercent: z.literal(UNUSUAL_PERCENTS).nullable().default(DEFAULT_UNUSUAL_PERCENT),
		unusualFromCents: z.number().int().positive().nullable().default(null),
		currency: listedCurrencyCode,
		exponent: z.number().int()
	})
	.strict()
	.refine(({ largeChargeCents, lowBalanceCents, unusualFromCents, ...pair }) => {
		return (
			denominationOf(pair.currency)?.exponent === pair.exponent &&
			Math.max(largeChargeCents ?? 0, unusualFromCents ?? 0) <=
				maxMinorUnits(MAX_MANUAL_AMOUNT_MAJOR, pair) &&
			Math.abs(lowBalanceCents ?? 0) <= maxMinorUnits(MAX_NET_WORTH_BALANCE_MAJOR, pair)
		);
	});

const base64Of = (bytes: number) => z.string().max(Math.ceil(bytes / 3) * 4);
const backupPdfStyleSchema = z
	.object({
		style: z.unknown().transform((given, ctx) => {
			const style = readPdfStyle(given);
			if (style) return style;
			ctx.addIssue({ code: 'custom', message: 'Not a PDF style' });
			return z.NEVER;
		}),
		/** Base64, each checked by the restore as an upload is. */
		logoPng: base64Of(MAX_LOGO_BYTES).nullable(),
		font: base64Of(MAX_DRAWN_FONT_BYTES).nullable()
	})
	.strict();

/** A bank or file transaction the member deleted (#1870): what keeps it out, and its day. */
const backupDeletedTransactionSchema = z
	.object({
		accountId: z.string().min(1),
		keyHash: z.string().regex(/^[0-9a-f]{64}$/),
		date: isoDateString
	})
	.strict();

const backupRecurringStreamActionSchema = z
	.object({
		id: z.string().min(1),
		kind: z.enum(['IGNORE', 'PAID', 'EXCLUDE']),
		direction: z.enum(['income', 'expense']),
		normalizedLabel: z.string().min(1).max(MAX_PORTABLE_STRING),
		label: z.string().min(1).max(MAX_PORTABLE_STRING),
		// Bound above MAX_PORTABLE_STRING on purpose, and legal there: the column carries a
		// `@db.Text` override in NATIVE_TYPE_OVERRIDES, so MySQL stores it as `text` like every
		// other provider. See MAX_ANCHOR_IDS for why the two bounds are a pair.
		anchorTransactionIds: z.string().max(MAX_ANCHOR_CELL_CHARS),
		dueDate: isoDateString.nullable(),
		createdAt: isoDateString,
		updatedAt: isoDateString
	})
	.strict();

/**
 * The most rows a file may hold of each kind the restore writes one statement at a time, because
 * it needs the id each one is given (#1436). Far past what a person builds in the app: 20,000
 * imports is five a day for eleven years. Only receipts are capped as they are added, by the same
 * number; a member past another of them
 * cannot restore their own export, and is refused before anything is erased.
 */
export const MAX_RESTORED = {
	accounts: 1_000,
	categories: 5_000,
	importBatches: 20_000,
	categoryRules: 5_000,
	tags: 5_000,
	netWorthAccounts: 1_000,
	bankConnections: 1_000,
	receipts: MAX_RECEIPTS_PER_MEMBER
} as const;

/** Far above the six blocks there are, so a later version's file passes and a flood does not. */
const MAX_DASHBOARD_BLOCKS = 50;
const dashboardBlockName = z.string().max(50);
const dashboardBlockNames = z.array(dashboardBlockName).max(MAX_DASHBOARD_BLOCKS);
const backupDashboardLayoutSchema = z.object({
	grid: z
		.array(z.object({ name: dashboardBlockName, x: z.int(), w: z.int(), h: z.int() }))
		.max(MAX_DASHBOARD_BLOCKS)
		.nullable(),
	order: dashboardBlockNames.nullable(),
	hidden: dashboardBlockNames
});

export const backupExportSchema = z
	.object({
		formatVersion: z.literal(1),
		exportedAt: isoDateString,
		userEmail: z.string().min(1),
		// The member's base currency (#1483). Optional, so a file written before it restores and
		// leaves the base as it was. Held to `setBaseCurrency`'s own rule: a listed code only.
		baseCurrency: listedCurrencyCode.optional(),
		// What the member says about themselves (#1905). Optional, so an older file leaves it as it is.
		profile: z
			.object({
				firstName: storedPersonName.nullable(),
				lastName: storedPersonName.nullable(),
				birthDate: isoDateString.nullable()
			})
			.strict()
			.refine(({ birthDate }) => birthDate === null || isBirthDate(birthDate))
			.optional(),
		// Which blocks the dashboard shows and where (#1882). Optional like `baseCurrency`; null is the
		// default layout. The names are read by `dashboardBlocks` at the restore, which drops one
		// this version does not know, so a file from a later version still restores.
		dashboardLayout: backupDashboardLayoutSchema.nullable().optional(),
		accounts: z.array(backupAccountSchema).max(MAX_RESTORED.accounts),
		categories: z.array(backupCategorySchema).max(MAX_RESTORED.categories),
		importBatches: z.array(backupImportBatchSchema).max(MAX_RESTORED.importBatches),
		// DEFAULTED, not required, because an export format is a CONTRACT: a file produced by a
		// version before column mappings existed must still restore. Same treatment as
		// `bankConnections`, which has its own backward-compatibility test for the same reason.
		// Making it required was the first attempt and the suite refused it by name.
		columnMappings: z.array(backupColumnMappingSchema).default([]),
		transactions: z.array(backupTransactionSchema),
		// Absent from exports predating it (#1870): empty, so what was deleted can come back. One per
		// account and key, as the unique key stores it. No cap, like the transactions: written in slices.
		deletedTransactions: z
			.array(backupDeletedTransactionSchema)
			.refine(
				(rows) => new Set(rows.map((r) => `${r.accountId}|${r.keyHash}`)).size === rows.length
			)
			.default([]),
		monthlyBudgets: z.array(backupMonthlyBudgetSchema),
		categoryRules: z.array(backupCategoryRuleSchema).max(MAX_RESTORED.categoryRules),
		categorizationRules: z.array(backupCategorizationRuleSchema),
		categoryNatureMappings: z.array(backupCategoryNatureMappingSchema),
		// Absent from exports predating net-worth backup coverage: defaulted to empty rather
		// than required, so an older file still restores (minus net-worth data) instead of
		// being rejected outright.
		netWorthAccounts: z
			.array(backupNetWorthAccountSchema)
			.max(MAX_RESTORED.netWorthAccounts)
			.default([]),
		netWorthSnapshots: z.array(backupNetWorthSnapshotSchema).default([]),
		// Absent from exports predating savings goals: defaulted to empty rather than required.
		savingsGoals: z.array(backupSavingsGoalSchema).default([]),
		// Absent from exports predating bank connections: defaulted to empty.
		bankConnections: z
			.array(backupBankConnectionSchema)
			.max(MAX_RESTORED.bankConnections)
			.default([]),
		// Absent from exports predating recurring stream actions: defaulted to empty.
		//
		// Bounded, because its size decides how
		// much work the restore does per row rather than in bulk: every transaction an action
		// anchors leaves the bulk `createMany` and gets its own `create`, inside the single
		// interactive transaction. Unbounded, a hand-edited file well under the upload limit
		// holds a pooled connection for the whole LONG_TRANSACTION_OPTIONS ceiling. It rolls
		// back cleanly — this is availability, not corruption — but the bound costs nothing: the
		// write cap is far past what detection can produce for one user.
		//
		// Bounded at MAX_IMPORTED_RECURRING_STREAM_ACTIONS, which is HIGHER than the write path's
		// own cap on purpose. See those two constants: the gap absorbs the small overshoot a
		// concurrent count-then-insert can produce, so that a user's own export is never refused.
		recurringStreamActions: z
			.array(backupRecurringStreamActionSchema)
			.max(MAX_IMPORTED_RECURRING_STREAM_ACTIONS)
			.default([]),
		// Absent from exports predating declared schedules (#189): defaulted to empty. Bounded by the
		// write path's own cap, which a member's own export cannot exceed.
		scheduledTransactions: z
			.array(backupScheduledTransactionSchema)
			.max(MAX_IMPORTED_SCHEDULED_TRANSACTIONS)
			.default([]),
		// Absent from exports predating typed exchange rates (#1452): defaulted to empty. One rate
		// per currency and date, as the unique key stores it: a file holding two would fail the
		// restore's insert on the key, so it is refused here with the reason instead. Bounded above
		// the write path's own cap (#1569), which a member's own export cannot exceed.
		memberRates: z
			.array(backupMemberRateSchema)
			.max(MAX_IMPORTED_MEMBER_RATES)
			.refine((rates) => new Set(rates.map((r) => `${r.currency}|${r.date}`)).size === rates.length)
			.default([]),
		// Absent from exports predating alerts (#1458): defaulted to empty, which restores the default
		// alerts. One row at most, as the member key stores it.
		alertSettings: z.array(backupAlertSettingsSchema).max(1).default([]),
		// Absent from exports predating the look of PDFs (#1722): empty, which restores the default one.
		pdfStyles: z.array(backupPdfStyleSchema).max(1).default([]),
		// Absent from exports predating the import memory: defaulted to empty, like every other
		// array added after 1.0, so a file written before it still restores. EMPTY in every export
		// since #599 and ignored by the restore: see `backupImportSourceSignatureSchema` above.
		//
		// NO per-array bound, and the absence is reasoned rather than forgotten. The three arrays
		// that carry one (recurringStreamActions, transactionTags, transactionSplits) all leave
		// the bulk `createMany` and get a `create` per row inside the single interactive
		// transaction, which is what lets a hand-edited file well under the upload limit hold a
		// pooled connection. A signature needs no generated id captured, because nothing
		// references one, so the restore writes the whole array with `createMany` and the per-row
		// cost those bounds exist for is not incurred. BACKUP_MAX_JSON_NODES bounds the document.
		//
		// An absolute cap was considered and refused for the reason a fabricated invariant always
		// is: nothing limits how many distinct file shapes one account has been fed, so any number
		// here would eventually refuse somebody's own export.
		importSourceSignatures: z.array(backupImportSourceSignatureSchema).default([]),
		// Absent from exports predating tags: defaulted to empty.
		tags: z.array(backupTagSchema).max(MAX_RESTORED.tags).default([]),
		// Absent from exports predating tags: defaulted to empty.
		//
		// Bounded RELATIVE to the transactions array, not by an absolute number, and for the same
		// reason recurringStreamActions is bounded at all (see that comment): every tagged
		// transaction leaves the bulk `createMany` and gets its own `create` inside the single
		// interactive transaction, so an unbounded pair array lets a hand-edited file well under
		// the upload limit hold a pooled connection for the whole LONG_TRANSACTION_OPTIONS
		// ceiling. It rolls back cleanly, so this is availability, not corruption.
		//
		// Relative rather than absolute because, unlike recurring stream actions, tagging has no
		// write-path cap to double: tagging every transaction you own is legitimate, so any
		// absolute number would eventually refuse somebody's own export. The ceiling a legal
		// export cannot exceed is transactions x MAX_TAGS_PER_TRANSACTION, which is exactly what
		// is asserted, in a superRefine because the bound depends on a sibling key.
		//
		// That ceiling is a claim about every write path, not just about setTransactionTags, and it
		// only holds because each of them enforces the per-transaction cap. A security review found
		// the bulk path had shipped without doing so, which would have produced an export this very
		// validator refuses, on the user's own untampered file. Any new path that ADDS a link, as
		// opposed to replacing a transaction's whole set, has to count first. See the cap check in
		// server/tags/bulk.ts.
		transactionTags: z.array(backupTransactionTagSchema).default([]),

		// Bounded relative to the transactions array, exactly as transactionTags is and for the
		// same reason: every split transaction leaves the bulk `createMany` and gets its own
		// `create` inside the single interactive transaction, so an unbounded array lets a
		// hand-edited file well under the upload limit hold a pooled connection for the whole
		// LONG_TRANSACTION_OPTIONS ceiling.
		//
		// Relative rather than absolute because splitting every transaction you own is legitimate,
		// so any absolute number would eventually refuse somebody's own export. The ceiling a legal
		// export cannot exceed is transactions x MAX_SPLITS_PER_TRANSACTION.
		//
		// Note the version-skew this accepts, knowingly and for the reason `.strict()` already
		// accepts it everywhere else: an export from a future build with a higher cap will not
		// restore here.
		transactionSplits: z.array(backupTransactionSplitSchema).default([]),
		// Absent from exports predating receipts (#1459): defaulted to empty. Bounded by the write
		// path's own cap: each transaction carrying one leaves the bulk `createMany`, as above.
		receipts: z.array(backupReceiptSchema).max(MAX_RESTORED.receipts).default([])
	})
	.strict()
	.superRefine((payload, ctx) => {
		const accountIds = new Set(payload.accounts.map(({ id }) => id));
		if (payload.deletedTransactions.some(({ accountId }) => !accountIds.has(accountId))) {
			ctx.addIssue({
				code: 'custom',
				path: ['deletedTransactions'],
				message: 'a deleted transaction names an account missing from the file'
			});
		}

		const ceiling = payload.transactions.length * MAX_TAGS_PER_TRANSACTION;
		if (payload.transactionTags.length > ceiling) {
			ctx.addIssue({
				code: 'custom',
				path: ['transactionTags'],
				message: `transactionTags exceeds ${ceiling}, the most ${payload.transactions.length} transactions can legally carry`
			});
		}

		const splitCeiling = payload.transactions.length * MAX_SPLITS_PER_TRANSACTION;
		if (payload.transactionSplits.length > splitCeiling) {
			ctx.addIssue({
				code: 'custom',
				path: ['transactionSplits'],
				message: `transactionSplits exceeds ${splitCeiling}, the most ${payload.transactions.length} transactions can legally carry`
			});
		}
	});

export type BackupExport = z.infer<typeof backupExportSchema>;

/**
 * Faults read before the rest of a file is left unread. Each costs far more memory than the row it
 * describes, and nobody is shown more than which kinds of record are wrong.
 */
export const MAX_REPORTED_ISSUES = 1_000;

/**
 * The faults of the file's rows, when there are enough of them to stop there. `null` otherwise:
 * the schema then reads the whole file and has the last word, so nothing is ever ACCEPTED here.
 */
function faultsPastLimit(input: unknown): z.ZodError<BackupExport> | null {
	if (typeof input !== 'object' || input === null) return null;
	const issues: z.core.$ZodIssue[] = [];
	const refusal = () => new z.ZodError(issues) as z.ZodError<BackupExport>;
	const datesAtFault = new Set<string>();
	let faults = 0;
	for (const [key, member] of Object.entries(backupExportSchema.shape)) {
		const rows = (input as Record<string, unknown>)[key];
		const list = member instanceof z.ZodDefault ? member.unwrap() : member;
		if (!Array.isArray(rows) || !(list instanceof z.ZodArray)) continue;
		for (const [index, row] of rows.entries()) {
			const read = (list.element as z.ZodType).safeParse(row);
			if (read.success) continue;
			faults += read.error.issues.length;
			for (const issue of read.error.issues) {
				// The first date of each kind only: it is what `restoreRefusal` names, and it needs every
				// kind, so dates alone never stop the reading.
				if (isRangeIssue(issue)) {
					if (datesAtFault.has(key)) continue;
					datesAtFault.add(key);
				}
				issues.push({ ...issue, path: [key, index, ...issue.path] });
			}
			if (issues.length >= MAX_REPORTED_ISSUES) return refusal();
		}
	}
	return faults >= MAX_REPORTED_ISSUES ? refusal() : null;
}

/**
 * The restore door's one call into the validator: `safeParse`, but it REFUSES where Zod raises.
 *
 * Zod 4's length checks (`.min`, `.max`, `.length`) skip a value only when it has no `length`, not
 * when its type check already failed. So `{"length":{"toString":1,"valueOf":1}}` in a bounded string
 * field reaches `length >= minimum`, and turning that object into a number raises `TypeError:
 * Cannot convert object to primitive value` out of `safeParse` (#1608). JSON.parse makes that
 * object: own keys named `toString` and `valueOf` shadow the callable ones. Every bounded field in
 * this schema has the gap, so it is closed here once rather than at each of them.
 *
 * Anything the validator raises becomes one refusal at the root, marked so that `restoreRefusal`
 * names it `unreadable` and the route logs it apart from an ordinary schema refusal: a raise from
 * one of our own refinements on a real export would otherwise hide as « file invalid ». The issue
 * carries no `input`, so the uploaded file can never reach a log through the error.
 */
export function parseBackupExport(input: unknown): z.ZodSafeParseResult<BackupExport> {
	try {
		const faults = faultsPastLimit(input);
		if (faults) return { success: false, error: faults };
		return backupExportSchema.safeParse(input);
	} catch {
		const raised = new z.ZodError([
			{
				code: 'custom',
				path: [],
				message: 'The validator could not read a value',
				params: { refusal: VALIDATOR_RAISED },
				input: undefined
			}
		]);
		return { success: false, error: raised as z.ZodError<BackupExport> };
	}
}
