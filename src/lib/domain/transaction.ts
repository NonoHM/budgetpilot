import { MAX_MANUAL_AMOUNT_MAJOR, maxMinorUnits, type Denomination } from './money';

/** `adjustment` is a row the app adds to close a statement's difference (#187), see `isAdjustment`. */
export type TransactionSource =
	| 'manual'
	| 'adjustment'
	| 'csv'
	| 'revolut'
	| 'banque_populaire'
	| 'mock_connector'
	| 'enablebanking';

export type TransactionKind = 'income' | 'expense';
export type TransactionNature =
	'income' | 'spending' | 'transfer' | 'investment' | 'refund' | 'fee' | 'uncategorized';

export const TRANSACTION_NATURES = [
	'income',
	'spending',
	'transfer',
	'investment',
	'refund',
	'fee',
	'uncategorized'
] as const;

export interface Transaction {
	id: string;
	date: string;
	label: string;
	amountCents: number;
	type?: TransactionKind;
	category: string;
	source: TransactionSource;
	nature?: TransactionNature;
	natureSource?: 'manual' | 'category' | 'default';
	/** True when this row is one leg of a CONFIRMED transfer pair (#1189). Set by the row mapper
	 *  (`mapTransactionWithNature`), whose input requires the link column; the partner's id never
	 *  leaves the server. Read through `countedInIncomeAndExpense` (domain/allocation.ts), #212. */
	transferPaired?: boolean;
	/** Set when `amountCents` was converted into the base currency at the row's date (#1453): what
	 *  the bank said. Streams are grouped on it, since a converted amount moves with the rate. */
	original?: { amountCents: number; currency: string };
}

/**
 * Whether a row stands for a difference nobody could explain rather than for a payment. It counts in
 * every sum and list, and never as a payment made: it is no occurrence of a detected bill, settles no
 * declared one, and is proposed as no side of a transfer.
 */
export function isAdjustment(transaction: { source?: string }): boolean {
	return transaction.source === ('adjustment' satisfies TransactionSource);
}

export interface TransactionClassificationSuggestion {
	transactionId: string;
	suggestedCategory: string | null;
	suggestedNature: TransactionNature | null;
	confidence: number;
	reason: string;
}

/**
 * A violation as a code, never as a sentence: `validateTransaction` used to return eleven
 * French sentences that five CSV parsers forwarded verbatim, so the parsers were relaying
 * language rather than writing it. Language for these codes lives only in the message
 * catalogue (`import_refusal_tx_<code>`) and, temporarily, in the dashboard's legacy shim
 * (`src/lib/server/budget/dashboard.ts`), which reproduces today's HTTP 400 wording exactly
 * until #299 decides whether the route maps the code or the page renders it.
 */
export type TransactionValidationCode =
	| 'id-required'
	| 'invalid-iso-date'
	| 'amount-cents-required'
	| 'zero-amount'
	| 'amount-too-large'
	| 'invalid-type'
	| 'label-required'
	| 'label-too-long'
	| 'category-required'
	| 'category-too-long'
	| 'invalid-nature'
	// #758. A calendar-valid date whose year no engine stores faithfully. Distinct from
	// `invalid-iso-date` because the date IS one, and saying otherwise would send the reader
	// looking for a malformed cell.
	| 'date-out-of-range';

export const TRANSACTION_VALIDATION_CODES = [
	'id-required',
	'invalid-iso-date',
	'date-out-of-range',
	'amount-cents-required',
	'zero-amount',
	'amount-too-large',
	'invalid-type',
	'label-required',
	'label-too-long',
	'category-required',
	'category-too-long',
	'invalid-nature'
] as const satisfies readonly TransactionValidationCode[];

export type TransactionValidationResult =
	{ ok: true } | { ok: false; violations: TransactionValidationCode[] };

const MAX_LABEL_LENGTH = 120;
const MAX_CATEGORY_LENGTH = 60;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function getTransactionKind(transaction: {
	amountCents: number;
	// Wider than Transaction's: a stored row's column is a nullable string.
	type?: string | null;
}): TransactionKind {
	if (transaction.type === 'income' || transaction.type === 'expense') return transaction.type;
	return transaction.amountCents >= 0 ? 'income' : 'expense';
}

/**
 * A stored magnitude, given the sign its DIRECTION implies. The single definition of "what sign
 * does this money figure carry on screen".
 *
 * THE STORED SIGN IS NOT THE DIRECTION, and that is the whole reason this exists.
 * `server/import/persist.ts` writes `Math.abs(amountCents)` and puts the direction in `type`, so a
 * CSV-imported expense sits in the database as a POSITIVE number. Every aggregate in the app
 * already knows this — the totals, the per-nature buckets and the CSV export all take
 * `Math.abs(...)` and resolve the direction through `getTransactionKind` — but the transactions
 * list rendered `formatCents(tx.amountCents)` raw and took only its COLOUR from `type`.
 *
 * Measured before the fix, in one list: two CSV-imported July rows read « 90,00 € » and
 * « 60,00 € » beside seeded August rows reading « -16,00 € » and « -80,00 € ». All four are
 * expenses. So an imported expense showed as a positive amount, distinguished from an income only
 * by being rose rather than emerald — a false figure, and colour as the sole encoding of a
 * difference, which the design plate forbids.
 *
 * DERIVED AT READ, NOT NORMALISED AT WRITE, and the reasoning belongs here because the opposite
 * choice looks tidier. Normalising the column would need a data migration on three separate
 * provider histories, rewriting every row a user has ever imported, and it would still leave the
 * derivation in place for the rows written before it ran. More decisively, it would not remove the
 * second source of truth it is meant to remove: `type` is nullable, `getTransactionKind` already
 * falls back to the sign only when it is absent, and every money read in the app already treats
 * `type` as the authority. Deriving here makes the LIST agree with the aggregates it sits next to;
 * writing a sign into the column would make the column agree with itself and change nothing else.
 *
 * ZERO IS RETURNED UNSIGNED, and the branch is load-bearing rather than defensive. `-Math.abs(0)`
 * is NEGATIVE ZERO, and `Intl.NumberFormat` renders it « -0,00 € » — so without this line the
 * fixture's own `REGULARISATION NULLE` row, an expense of 0 cents, reads as a negative amount of
 * nothing. No numeric assertion can see it: `-0 === 0` is true, so `toBe(0)` and `toEqual(0)` both
 * pass on the defect. A test on this branch has to use `Object.is` or assert the FORMATTED string.
 * The CSV export is unaffected either way — `(-0).toFixed(2)` is `"0.00"` — which is exactly why
 * the divergence could exist between the two surfaces this function was written to reconcile.
 */
export function applyKindSign(amountCents: number, kind: TransactionKind): number {
	const magnitude = Math.abs(amountCents);
	if (magnitude === 0) return 0;
	return kind === 'expense' ? -magnitude : magnitude;
}

/**
 * A predicate, so it RETURNS rather than throws, and the `Number.isNaN` line is what makes that
 * true rather than a description of intent.
 *
 * `ISO_DATE_PATTERN` admits any two digits for month and day, so `2026-13-45` reaches
 * `new Date(...)`, which answers an Invalid Date, whose `toISOString()` raises `RangeError:
 * Invalid time value` instead of returning a sentinel. Measured over every `2026-MM-DD` with MM
 * and DD from 00 to 99, all 10000 of which pass the pattern: without this line **9628 throw** and
 * 372 return a boolean. The 372 are the real calendar days plus the handful JavaScript rolls over
 * rather than rejecting, which is why `2026-02-30` answers `false` cleanly and hides the whole
 * thing from the obvious test case.
 *
 * The line is not defensive. `date-predicate.spec.ts` exercises all 10000 and goes red without it.
 *
 * AND IT DEMOTES THE PATTERN, which is worth stating because the pattern still reads like the
 * guarantee. Widening it to `/^.*$/` in a break-check left every test in that spec GREEN, so the
 * two versions were compared over a 10019-string corpus: the answers differ on **zero**. Anything
 * the pattern would have refused now either produces an Invalid Date, caught one line below, or a
 * valid one whose ISO prefix cannot equal the input. The pattern is kept as an early return that
 * avoids allocating a `Date` per CSV row, not as the thing making this function total, and no test
 * here proves it load-bearing because none can.
 */
export function isValidIsoDate(value: string): boolean {
	if (!ISO_DATE_PATTERN.test(value)) return false;

	const date = new Date(`${value}T00:00:00.000Z`);
	if (Number.isNaN(date.getTime())) return false;
	return date.toISOString().slice(0, 10) === value;
}

/**
 * THE YEARS A DATE MAY CARRY INTO A `DateTime` COLUMN, inclusive, decided once (#758).
 *
 * ## What was measured
 *
 * Every year the import parser reaches (0000 to 9999, and past 9999 on a restore) was written
 * through the real write path and read back on all three engines, 2026-09-27:
 * - SQLite stores and reads back every one of them.
 * - PostgreSQL throws `22008` for year 0000 (it has no year zero), and stores year 10000 but reads
 *   it back as an Invalid Date.
 * - MariaDB keeps `0000-01-16` in the column and the application reads it back as `2000-01-16`;
 *   every year from 0001 to 0099 comes back between 1950 and 2049; it throws `1292` for
 *   `0000-02-29` and for year 10000.
 * `storableYears.db-smoke.ts` re-measures the boundary on each engine.
 *
 * ## Why 1000 and not 0100, which also measured faithful
 *
 * MariaDB documents `DATETIME` as supporting values between `1000-01-01` and `9999-12-31`, and
 * MySQL, whose leg CI also names, documents the same range and says that « "supported" means that
 * although earlier values might work, there is no guarantee ». 0100 to 0999 happened to read back
 * correctly on the version measured; 0001 to 0099 are the same « might work » and do not. A bound
 * resting on the undocumented behaviour of one engine version is a guess, so the bound is the
 * documented one.
 *
 * ## What the comparable products do
 *
 * Firefly III refuses a transaction date before 1970 (`app/Rules/IsDateOrTime.php`), a bound
 * stricter than any engine needs. Actual Budget puts no bound on its import parser, and stores a
 * date as the integer `YYYYMMDD` (`toDateRepr` in `loot-core/src/server/models.ts`), which reads
 * back correctly only for four-digit years without a leading zero: `0999-12-31` becomes the
 * integer 9991231 and comes back as `9991-23-1`. Both, in their own way, keep to 1000 and above.
 * The citations with their commits are in the PR that closed #758.
 *
 * ## Why 1970 was not taken from Firefly III
 *
 * Every engine stores 1000 to 1969 exactly, and a statement from before 1970 is a real statement.
 * The range exists to refuse what would be written WRONG, not what is merely old.
 */
export const STORABLE_YEARS = { first: 1000, last: 9999 } as const;

/**
 * The first storable day, as an ISO date: the floor of every « all time » period (#758). Derived,
 * so the period cannot start somewhere the range does not, which is how a 1970 floor silently
 * dropped every row from 1000 to 1969 out of the all-time totals.
 */
export const FIRST_STORABLE_DAY = `${String(STORABLE_YEARS.first).padStart(4, '0')}-01-01`;

/**
 * Whether a year is inside `STORABLE_YEARS`. THE ONE COMPARISON: every path that decides whether a
 * date may be written asks here, the import row reader (`readRowDate`), the domain's own
 * `validateTransaction`, the bank connector and the restore validator, so the bound cannot differ
 * between the path that refuses a row and the one that refuses a backup.
 *
 * Pure: no clock, no locale.
 */
export function isStorableYear(year: number): boolean {
	return Number.isInteger(year) && year >= STORABLE_YEARS.first && year <= STORABLE_YEARS.last;
}

/** A `YYYY-MM` calendar month whose year is storable (#1456's carry start). */
export function isStorableMonth(value: string): boolean {
	return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && isStorableYear(Number(value.slice(0, 4)));
}

/**
 * A calendar-valid ISO `yyyy-mm-dd` whose year is storable. False for anything that is not a date,
 * so « storable » is never true of a non-date.
 *
 * The year is the first four characters, which `isValidIsoDate` guarantees are the year: its
 * pattern is four digits, a dash, and it rejects any string whose round trip through `Date`
 * differs.
 */
export function isStorableIsoDate(value: string): boolean {
	return isValidIsoDate(value) && isStorableYear(Number(value.slice(0, 4)));
}

/**
 * HOW FAR AHEAD OF TODAY A DATE MAY BE ENTERED, in whole years (#1565). The future side of the
 * range: `STORABLE_YEARS` stops at what an engine can hold, and a row dated 9999 is held perfectly
 * well, on top of the list for good.
 *
 * - `transaction`: an imported or typed row. A statement is about the past, and the furthest
 *   ordinary future date is a deferred debit or a booked transfer, weeks away.
 * - `scheduledFirstDate`: the first date of a declared payment, which can be a loan or a lease that
 *   starts years from now.
 *
 * Asked only where a NEW date enters. Never by the restore, nor by anything reading stored rows: the
 * answer moves with the clock, and a row accepted once must stay restorable (AGENTS.md, « Code
 * style », the stored and recomputed rule). Nor by the bank sync, where refusing one row stops the
 * whole account: the bank's own booked rows are stored as it dates them.
 */
export const MAX_YEARS_AHEAD = { transaction: 1, scheduledFirstDate: 10 } as const;

/**
 * Whether an ISO date is past that bound, counted from `now` in UTC. The same day of the last year is
 * still inside. Pure: the caller passes the clock.
 *
 * Compared as text, so 29 February needs no case: `2029-02-29` is no date, and still sorts between
 * the 28th, inside, and 1 March, outside.
 */
export function isTooFarAhead(
	isoDate: string,
	kind: keyof typeof MAX_YEARS_AHEAD,
	now: Date
): boolean {
	const today = now.toISOString().slice(0, 10);
	return isoDate > `${Number(today.slice(0, 4)) + MAX_YEARS_AHEAD[kind]}${today.slice(4)}`;
}

/**
 * NO CHECK FOR A CONTROL CHARACTER HERE, AND NONE BELONGS HERE (#652).
 *
 * A stranded control character in `label` throws `SQLSTATE 22021` on PostgreSQL when
 * `persist.ts` writes the row. The check for it, `hasStrandedControlCharacter`, lives in
 * `$lib/server/import/utils/safety.ts` instead of as a violation here, because this module is
 * pure `$lib/domain` — no `$lib/server`, `$app/*` or Prisma import, by AGENTS.md's directory rule
 * — and that predicate is `$lib/server` code. Adding a `label-control-character` violation here
 * would mean either importing across that boundary (refused) or re-deriving the same character
 * class as a second, independent copy — the exact duplicated predicate this repository's own
 * testing rules warn against, silently divergeable the day one copy is edited and the other is
 * not. The five CSV profile parsers call `hasStrandedControlCharacter` directly instead.
 */
export function validateTransaction(
	transaction: Transaction,
	/** The pair `amountCents` is in: the bound is one million MAJOR units of it (#1451). */
	denomination: Denomination
): TransactionValidationResult {
	const violations: TransactionValidationCode[] = [];

	if (!transaction.id.trim()) violations.push('id-required');
	if (!isValidIsoDate(transaction.date)) violations.push('invalid-iso-date');
	else if (!isStorableIsoDate(transaction.date)) violations.push('date-out-of-range');
	if (!Number.isInteger(transaction.amountCents)) violations.push('amount-cents-required');
	if (transaction.amountCents === 0) violations.push('zero-amount');
	if (Math.abs(transaction.amountCents) > maxMinorUnits(MAX_MANUAL_AMOUNT_MAJOR, denomination))
		violations.push('amount-too-large');
	if (transaction.type && transaction.type !== 'income' && transaction.type !== 'expense')
		violations.push('invalid-type');
	if (!transaction.label.trim()) violations.push('label-required');
	if (transaction.label.length > MAX_LABEL_LENGTH) violations.push('label-too-long');
	if (!transaction.category.trim()) violations.push('category-required');
	if (transaction.category.length > MAX_CATEGORY_LENGTH) violations.push('category-too-long');
	if (transaction.nature && !isTransactionNature(transaction.nature))
		violations.push('invalid-nature');

	if (violations.length === 0) return { ok: true };
	return { ok: false, violations };
}

export function isTransactionNature(value: string): value is TransactionNature {
	return (TRANSACTION_NATURES as readonly string[]).includes(value);
}
