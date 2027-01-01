import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { carriedCents, type CategoryBudget } from '$lib/domain/budget';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { heldCategoryName } from '$lib/server/categories/service';
import { addOnceFromForm } from '$lib/server/database/formKey';
import { withMemberLock } from '$lib/server/database/memberTransaction';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { categoryDisplayName } from '$lib/domain/categoryLabels';
import { normalizeForMatch } from '$lib/domain/normalize';
import {
	isTransientWriteConflict,
	isUniqueConstraintViolation,
	withConcurrentWriteRetry
} from '$lib/server/database/upsert';
import type { Transaction, TransactionValidationCode } from '$lib/domain/transaction';
import { allocateByCategory, type CategoryAllocation } from '$lib/domain/allocation';
import {
	isStorableMonth,
	isTooFarAhead,
	MAX_YEARS_AHEAD,
	STORABLE_YEARS,
	validateTransaction
} from '$lib/domain/transaction';
import { MAX_NOTE_LENGTH, normalizeNote } from '$lib/domain/transactionNote';
import { leftOutOf } from '$lib/domain/leftOut';
import { parseManualAmountCents, type Denomination } from '$lib/domain/money';
import type { DateRange } from '$lib/server/date-range';
import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { Prisma } from '$lib/server/database/generated/sqlite/client';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { normalizeId, transactionKindWhere } from '$lib/server/transactions/where';
import { collectAllTransactions } from '$lib/server/transactions/batch';
import {
	inTotalsCurrency,
	MANUAL_ACCOUNT_NAME,
	totalsCurrency
} from '$lib/server/money/totalsCurrency';
import { convertRows, type Coverage } from '$lib/server/money/conversion';
import {
	buildCategoryNatureMap,
	getEffectiveCategory,
	mapTransactionAllocations,
	mapTransactionWithNature,
	type CategoryNatureMappingRecord,
	type SplitRow,
	type TransactionRowForMapping
} from '$lib/server/transactions/nature';
import { logReferenceRefused } from '$lib/server/logging/authz';

const MONTH_PATTERN = /^\d{4}-\d{2}$/;
const MAX_BUDGET_CATEGORY_LENGTH = 80;

/**
 * Byte identical to the message this route threw before the refusal contract landed.
 * Temporary, and deliberately not improved here: fixing it is a behaviour change on a
 * journey this chantier is not about, and it must not ride inside a mechanical diff.
 * Replaced by #299, which decides whether the route maps the code or the page renders it.
 */
const LEGACY_FR: Record<TransactionValidationCode, string> = {
	'id-required': 'id requis',
	'invalid-iso-date': 'date ISO invalide',
	// #758, added after the shim froze: a new code needs a sentence here or the type fails. Built
	// from the one definition so it cannot name a range the check does not apply.
	'date-out-of-range': `année hors plage (de ${STORABLE_YEARS.first} à ${STORABLE_YEARS.last})`,
	'amount-cents-required': 'montant en centimes requis',
	'zero-amount': 'montant nul interdit',
	'amount-too-large': 'montant trop élevé',
	'invalid-type': 'type invalide',
	'label-required': 'libellé requis',
	'label-too-long': 'libellé trop long',
	'category-required': 'catégorie requise',
	'category-too-long': 'catégorie trop longue',
	'invalid-nature': 'nature invalide'
};

/** Re-exported for callers/tests that historically imported it from here (dashboard.ts). The
 *  actual implementation lives in domain/money.ts, per the architecture posture (pure logic
 *  belongs in domain/, not server/). */
export { parseManualAmountCents } from '$lib/domain/money';

export interface DashboardData {
	/**
	 * The IDENTITY view: one entry per bank line. Read this to ask what happened, how many times,
	 * when, and under what label. Never to ask where the money went — a split transaction still
	 * appears here once, carrying its whole amount under its parent category, and summing these
	 * per category is the double-count this whole design exists to prevent.
	 */
	transactions: Transaction[];
	/**
	 * The MONEY view: one entry per (category, amount) pair. An unsplit transaction contributes
	 * exactly one, so the two arrays have the same total and differ only in how it is attributed.
	 *
	 * CategoryAllocation is deliberately not assignable to Transaction, so passing this to
	 * detectRecurringFlows or any other identity-side consumer is a compile error rather than a
	 * review comment.
	 */
	allocations: CategoryAllocation[];
	budgets: CategoryBudget[];
	categoryNatureMappings: CategoryNatureMappingRecord[];
	/** What the money above did with rows in another currency (#1453): converted at their date into
	 *  the base, or left out for want of a rate. A comparison across reads must check `leftOut`. */
	coverage: Coverage;
}

/** Account-level transaction facts, period-independent. See readAccountTransactionSpan. */
export interface AccountTransactionSpan {
	count: number;
	/** ISO `yyyy-mm-dd`, null exactly when count is 0. */
	firstDate: string | null;
	/** ISO `yyyy-mm-dd`, null exactly when count is 0. */
	lastDate: string | null;
}

export interface CreateTransactionInput {
	date: string;
	label: string;
	amount: string;
	category: string;
}

export interface SaveBudgetInput {
	category: string;
	limit: string;
	month?: string;
	/** The « carry unspent balance » checkbox as posted: absent, `true` or `false` (#1456). */
	carry?: string;
}

export interface MonthlyBudgetRecord {
	id: string;
	categoryName: string;
	amountCents: number;
	/** The month the carry was ticked in, null while off (#1456). */
	carryFromMonth: string | null;
	/** Unspent balance carried into the current month, recomputed on every read (#1456). */
	carriedCents: number;
	/** What may be spent this month: `amountCents` plus `carriedCents`. */
	availableCents: number;
	createdAt: string;
	updatedAt: string;
}

/**
 * The month the app means by "now" — UTC, because every clock read it is compared against is UTC.
 *
 * It used to read the server's LOCAL month, and it is the only one that did. `readDashboardData`
 * builds its range with `Date.UTC`, `readBudgetMonth` bounds its own in UTC,
 * the forecast's `todayIso` is a `toISOString` slice, and `getCurrentBillsMonth` is UTC with its
 * own docstring saying why. A local month therefore disagreed with the figures it labelled for up
 * to two hours a month at CEST and up to fourteen at UTC+14.
 *
 * Measured before the fix, at 2026-08-31 23:30 UTC on a UTC+2 host: /budgets printed
 * « septembre 2026 » above August's spend, and `loadDashboardInsights` read September — so the
 * budget alerts silently vanished while the dashboard beside them still said August. Nothing was
 * missing from the page; the wrong month was simply named over the right numbers.
 *
 * `getRemainingDaysInMonth` follows this basis deliberately (see its own comment): the pair has to
 * agree about which month is current, or the pace insight reads zero days left in a month that has
 * just begun.
 */
export function getCurrentMonth(): string {
	return new Date().toISOString().slice(0, 7);
}

export function parseMonth(value: string | null): string {
	if (!value) return getCurrentMonth();
	if (!isValidMonth(value)) throw error(400, 'Mois invalide');
	return value;
}

/**
 * What the account holds, independent of any period: how many transactions exist at all, and the
 * first and last dates they span. `count === 0` is the only thing that means "this account has
 * never had data" — every other read on the dashboard is period-scoped or lookback-scoped and
 * cannot answer it.
 *
 * Sourced from Transaction and deliberately NOT from ImportBatch.periodStart/periodEnd: a manually
 * entered transaction carries no batch, so a batch-derived span reports an empty account for
 * someone whose only data was typed in.
 *
 * `firstDate`/`lastDate` are ISO `yyyy-mm-dd`, matching how Transaction.date is rendered everywhere
 * else on this page; both are null exactly when `count` is 0.
 *
 * One query. `_min`/`_max` under a leading `userId` equality are endpoint reads on the existing
 * index that begins with `(userId, date)`; `_count` is a counted range over the same index. The count is carried
 * rather than dropped because the state it feeds exists to refute "the import failed", and a row
 * count refutes that where a date range does not.
 */
export async function readAccountTransactionSpan(userId: string): Promise<AccountTransactionSpan> {
	const aggregate = await prisma.transaction.aggregate({
		where: { userId },
		_count: { _all: true },
		_min: { date: true },
		_max: { date: true }
	});
	return {
		count: aggregate._count._all,
		firstDate: toIsoDate(aggregate._min.date),
		lastDate: toIsoDate(aggregate._max.date)
	};
}

/** `firstDate` of the span above alone, for a reader that needs no count: the count reads the whole
 *  history (#1907). */
export async function readFirstTransactionDate(userId: string): Promise<string | null> {
	const first = await prisma.transaction.findFirst({
		where: { userId },
		orderBy: { date: 'asc' },
		select: { date: true }
	});
	return toIsoDate(first?.date ?? null);
}

function toIsoDate(value: Date | null): string | null {
	return value ? value.toISOString().slice(0, 10) : null;
}

export async function readDashboardData(
	userId: string,
	month: string,
	options: CarryOption = {},
	readRange: ReadDashboardRange = readDashboardDataForRange
): Promise<DashboardData> {
	const [year, monthNumber] = month.split('-').map(Number);
	return readRange(
		userId,
		{
			from: new Date(Date.UTC(year, monthNumber - 1, 1)),
			to: getNextMonthStart(month),
			budgetMonth: month
		},
		options
	);
}

/** `withCarry`: the two readers that compare spend with a limit ask for the carry (#1456). */
interface CarryOption {
	withCarry?: boolean;
}

type DashboardRange = Pick<DateRange, 'from' | 'to' | 'budgetMonth'>;

/** Reads one range, on its own or as a part of what `shareDashboardReads` already read. */
export type ReadDashboardRange = (
	userId: string,
	range: DashboardRange,
	options?: CarryOption
) => Promise<DashboardData>;

export const readDashboardDataForRange: ReadDashboardRange = async (
	userId,
	range,
	{ withCarry = false } = {}
) => {
	const read = await readRange(userId, range);
	return dashboardData(
		read,
		read.rows,
		read.leftOut,
		withCarry
			? await readCarriedCents(userId, read.budgets, range.budgetMonth, read.currency)
			: null
	);
};

/** One row, resolved for both views, and the two facts the coverage of a range is counted from. */
interface ReadRow {
	at: number;
	/** The currency it was converted from, null for a row in the base. */
	convertedFrom: string | null;
	transaction: Transaction;
	allocations: CategoryAllocation[];
}

type RangeRead = Awaited<ReturnType<typeof readRange>>;

const NO_SPLITS: SplitRow[] = [];

/** Rows per query: this select carries no to-many relation, so `batch.ts`'s cap does not apply. */
const ROWS_PER_READ = 10_000;

async function readRange(userId: string, { from, to }: Pick<DateRange, 'from' | 'to'>) {
	// Every figure this feeds (tiles, budgets, natures, forecast, bills, reports, insights) is a
	// sum, so every row is returned in the base (#313, #1453): converted at its date, or left out
	// and counted when it has no rate. The page counts the same rows through
	// `countForeignTransactions`, which calls the same predicate.
	const currency = await totalsCurrency(userId);
	const date = { gte: from, lt: to };
	const [read, budgets, mappings] = await Promise.all([
		collectAllTransactions(
			{ userId, date },
			{
				id: true,
				date: true,
				label: true,
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				source: true,
				natureManual: true,
				transferPairId: true,
				manualCategory: true,
				categoryId: true
			},
			{ order: 'desc', batchSize: ROWS_PER_READ }
		),
		prisma.monthlyBudget.findMany({
			where: { userId, ...inTotalsCurrency(currency) },
			orderBy: { categoryName: 'asc' }
		}),
		prisma.categoryNatureMapping.findMany({
			where: { userId },
			orderBy: { categoryName: 'asc' }
		})
	]);
	const resolved = await withCategoriesAndSplits(userId, date, read);
	const { rows: converted, dropped } = await convertRows(userId, resolved, currency);
	const mappingMap = buildCategoryNatureMap(mappings);

	return {
		currency,
		budgets,
		mappings,
		rows: converted.map((row): ReadRow => {
			const parent = mapTransactionWithNature(row, mappingMap);
			return {
				at: row.date.getTime(),
				convertedFrom: row.original?.currency ?? null,
				transaction: row.original ? { ...parent, original: row.original } : parent,
				allocations: mapTransactionAllocations(row, mappingMap, parent)
			};
		}),
		leftOut: dropped.map((row) => ({ at: row.date.getTime(), currency: row.currency }))
	};
}

/**
 * The names and the parts EFFECTIVE_CATEGORY_SELECT would bring, read beside the rows instead of
 * through them (#1902). As a relation, Prisma reads the parts with one parameter per row, which
 * holds a batch to 500 rows; asked by date range they take one query, and a member has few names.
 */
async function withCategoriesAndSplits<Row extends { id: string; categoryId: string | null }>(
	userId: string,
	date: { gte: Date; lt: Date },
	rows: readonly Row[]
): Promise<Array<Row & Pick<TransactionRowForMapping, 'category' | 'splits'>>> {
	if (rows.length === 0) return [];
	const [categories, parts] = await Promise.all([
		prisma.category.findMany({ where: { userId }, select: { id: true, name: true } }),
		prisma.transactionSplit.findMany({
			where: { transaction: { userId, date } },
			select: { transactionId: true, amountCents: true, position: true, categoryId: true },
			orderBy: { position: 'asc' }
		})
	]);
	const categoryOf = new Map(categories.map(({ id, name }) => [id, { name }]));
	const splitsOf = new Map<string, SplitRow[]>();
	for (const { transactionId, amountCents, position, categoryId } of parts) {
		const split = {
			amountCents,
			position,
			// Deleted between the two reads: what the row itself would say of a category that is gone.
			category: categoryOf.get(categoryId) ?? { name: UNCLASSIFIED_CATEGORY }
		};
		const siblings = splitsOf.get(transactionId);
		if (siblings) siblings.push(split);
		else splitsOf.set(transactionId, [split]);
	}
	// Onto the rows themselves, which only this read holds: a copy of each is a hundred thousand
	// objects more for a year of a long history.
	return rows.map((row) =>
		Object.assign(row, {
			category: (row.categoryId && categoryOf.get(row.categoryId)) || null,
			splits: splitsOf.get(row.id) ?? NO_SPLITS
		})
	);
}

/** `rows` and `leftOut` are the part of `read` asked for; `carried` is aligned with its budgets. */
function dashboardData(
	read: RangeRead,
	rows: readonly ReadRow[],
	leftOut: RangeRead['leftOut'],
	carried: number[] | null
): DashboardData {
	return {
		transactions: rows.map((row) => row.transaction),
		allocations: rows.flatMap((row) => row.allocations),
		budgets: read.budgets.map((budget, index) => ({
			category: budget.categoryName,
			limitCents: budget.amountCents,
			carriedCents: carried?.[index] ?? 0
		})),
		categoryNatureMappings: read.mappings.map((mapping) => ({
			id: mapping.id,
			categoryName: mapping.categoryName,
			nature: mapping.nature,
			createdAt: mapping.createdAt.toISOString(),
			updatedAt: mapping.updatedAt.toISOString()
		})),
		coverage: coverageOf(rows, leftOut)
	};
}

function coverageOf(rows: readonly ReadRow[], leftOut: RangeRead['leftOut']): Coverage {
	return {
		converted: leftOutOf(rows.flatMap(({ convertedFrom }) => convertedFrom ?? [])),
		leftOut: leftOutOf(leftOut.map(({ currency }) => currency))
	};
}

export interface SharedDashboardReads {
	/** Stands in for `readDashboardDataForRange`: the same answer, cut from the one read. */
	readRange: ReadDashboardRange;
	/** Stands in for `readSpendingByMonth`, for the months the window holds. */
	spendingByMonth: typeof readSpendingByMonth;
	/** What the whole window did with rows in another currency. */
	coverage: () => Promise<Coverage>;
}

/**
 * One read of `window` for a page whose blocks each ask for a part of it (#1902). The dashboard read
 * the current month three times and the last twelve three times.
 *
 * Made anew by each request and held by nothing else: what it read is one member's, as of that
 * request. A range that leaves the window, or another member's, is read on its own as before. The
 * same range gives the same arrays, so a block must not change the one it is given.
 */
export function shareDashboardReads(
	userId: string,
	window: Pick<DateRange, 'from' | 'to'>
): SharedDashboardReads {
	let whole: Promise<RangeRead> | undefined;
	const read = () => (whole ??= readRange(userId, window));
	const parts = new Map<string, Promise<DashboardData>>();
	const carries = new Map<string, Promise<number[]>>();

	const cut = async (from: number, to: number) => {
		const all = await read();
		const inside = ({ at }: { at: number }) => at >= from && at < to;
		return dashboardData(all, all.rows.filter(inside), all.leftOut.filter(inside), null);
	};
	const carriedInto = async (month: string) => {
		const { budgets, currency } = await read();
		return readCarriedCents(userId, budgets, month, currency, spending);
	};
	/** `readSpendingByMonth`, with the months the window holds whole taken from its rows. */
	const spending: typeof readSpendingByMonth = async (reader, from, to, currency) => {
		if (reader !== userId || to > window.to) return readSpendingByMonth(reader, from, to, currency);
		const { rows } = await read();
		const firstWhole = monthStartingFrom(window.from);
		if (from >= firstWhole) return spendingByMonth(rows, from, to);
		const until = to < firstWhole ? to : firstWhole;
		const before = await readSpendingByMonth(reader, from, until, currency);
		return new Map([...before, ...spendingByMonth(rows, until, to)]);
	};

	return {
		async readRange(reader, range, options = {}) {
			if (reader !== userId || range.from < window.from || range.to > window.to) {
				return readDashboardDataForRange(reader, range, options);
			}
			const [from, to] = [range.from.getTime(), range.to.getTime()];
			const part = await once(parts, `${from}:${to}`, () => cut(from, to));
			if (!options.withCarry) return part;
			const carried = await once(carries, range.budgetMonth, () => carriedInto(range.budgetMonth));
			return {
				...part,
				budgets: part.budgets.map((budget, index) => ({ ...budget, carriedCents: carried[index] }))
			};
		},
		spendingByMonth: spending,
		async coverage() {
			const { rows, leftOut } = await read();
			return coverageOf(rows, leftOut);
		}
	};
}

/** The first day of a month that is not before `date`. */
function monthStartingFrom(date: Date): Date {
	const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
	return start < date
		? new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))
		: start;
}

function spendingByMonth(
	rows: readonly ReadRow[],
	from: Date,
	to: Date
): Awaited<ReturnType<typeof readSpendingByMonth>> {
	const byMonth = new Map<string, Map<FoldedCategoryKey, number>>();
	for (const { at, allocations } of rows) {
		if (at < from.getTime() || at >= to.getTime()) continue;
		for (const { kind, date, category, amountCents } of allocations) {
			if (kind === 'expense') addSpending(byMonth, date.slice(0, 7), category, amountCents);
		}
	}
	return byMonth;
}

function once<T>(done: Map<string, Promise<T>>, key: string, run: () => Promise<T>): Promise<T> {
	const known = done.get(key) ?? run();
	done.set(key, known);
	return known;
}

type ManualEntry = Pick<Transaction, 'date' | 'label' | 'amountCents' | 'category'> & {
	type: 'income' | 'expense';
};
export type ManualEntryRefusal =
	| { refused: 'amount' }
	| { refused: 'too-far-ahead' }
	| { refused: 'fields'; violations: TransactionValidationCode[] };

/** What a transaction typed by hand must be, for the page and for the API (#1731). The category is a
 *  name its caller has already judged. */
export function checkManualEntry(
	input: CreateTransactionInput,
	denomination: Denomination
): ManualEntry | ManualEntryRefusal {
	const amountCents = parseManualAmountCents(input.amount, denomination);
	if (amountCents === null) return { refused: 'amount' };

	const entry: ManualEntry = {
		date: input.date.trim(),
		label: input.label.trim(),
		amountCents,
		type: amountCents >= 0 ? 'income' : 'expense',
		category: input.category
	};
	const validation = validateTransaction(
		{ ...entry, id: 'pending', source: 'manual' },
		denomination
	);
	if (!validation.ok) return { refused: 'fields', violations: validation.violations };
	if (isTooFarAhead(entry.date, 'transaction', new Date())) return { refused: 'too-far-ahead' };
	return entry;
}

/** The columns of a transaction typed by hand, in the account it lands in. */
export const manualEntryRow = (
	account: Denomination & { id: string },
	{ date, label, amountCents, type }: ManualEntry
) => ({
	currency: account.currency,
	exponent: account.exponent,
	accountId: account.id,
	date: new Date(`${date}T00:00:00.000Z`),
	label,
	amountCents,
	type,
	source: 'manual' as const
});

export async function createManualTransaction(
	userId: string,
	input: CreateTransactionInput & { note?: string },
	formKey?: string
): Promise<{ id: string; added: boolean }> {
	const form = { key: formKey, kind: 'transaction', fields: input } as const;
	return addOnceFromForm(userId, form, () => prepareManualTransaction(userId, input));
}

async function prepareManualTransaction(
	userId: string,
	input: CreateTransactionInput & { note?: string }
) {
	const note = normalizeNote(input.note);
	if (note.length > MAX_NOTE_LENGTH)
		throw error(400, m.transactions_error_note({ max: MAX_NOTE_LENGTH }));

	// A transaction is denominated by the bucket it lands in (#1451), so the amount is read at the
	// manual bucket's exponent and written in its pair, never in the application default. One read
	// of the bucket for both: a base change in between moves an empty bucket (#1478), and two reads
	// would parse at one pair and store at the other.
	const account = await ensureManualAccount(userId);
	const denomination = { currency: account.currency, exponent: account.exponent };
	const entry = checkManualEntry(
		{ ...input, category: normalizeBudgetCategoryName(input.category) },
		denomination
	);
	if ('refused' in entry) {
		if (entry.refused === 'amount') throw error(400, m.dashboard_error_invalid_amount());
		if (entry.refused === 'fields') {
			throw error(400, entry.violations.map((code) => LEGACY_FR[code]).join(', '));
		}
		throw error(400, m.dashboard_error_date_too_far_ahead({ years: MAX_YEARS_AHEAD.transaction }));
	}

	const category = await resolveCategoryByName(userId, entry.category);

	return async (db: TransactionClient) => {
		const { id } = await db.transaction.create({
			data: {
				...manualEntryRow(account, entry),
				userId,
				categoryId: category.id,
				notes: note || null
			},
			select: { id: true }
		});
		return { transactionId: id };
	};
}

/**
 * A write onto a category that already has a budget (#1561). One budget per category, so writing it
 * would replace the other one's limit and its carry: refused, with the id the screen opens instead.
 */
export class BudgetExistsError extends Error {
	constructor(
		categoryName: string,
		readonly budgetId: string | null
	) {
		super(m.budgets_error_exists({ name: categoryDisplayName(categoryName) }));
	}
}

/**
 * Runs a write of a budget on a category, under the member's lock, so that a rename or a deletion of
 * the category goes before or after it, never through it (#1837). One that committed since the
 * category was found is followed or refused.
 *
 * It must not land on another budget either. The unique key on the folded name refuses it, so two
 * tabs saving the same category cannot both pass a check made before either wrote.
 */
async function writeBudgetOn(
	userId: string,
	typedName: string,
	write: (tx: TransactionClient, categoryName: string) => Promise<unknown>
): Promise<void> {
	const { id } = await resolveCategoryByName(userId, typedName);
	let categoryName = typedName;
	try {
		await withMemberLock(
			userId,
			async (tx) => {
				const held = await heldCategoryName(tx, userId, id, typedName);
				// authz-exempt: this member's own row a moment ago, deleted since.
				if (held === null) throw error(404, m.categories_error_not_found());
				categoryName = held;
				await write(tx, held);
			},
			isTransientWriteConflict
		);
	} catch (caught) {
		if (!isUniqueConstraintViolation(caught)) throw caught;
		const existing = await prisma.monthlyBudget.findFirst({
			where: { userId, categoryNameKey: computeNameKey(categoryName) },
			select: { id: true }
		});
		throw new BudgetExistsError(categoryName, existing?.id ?? null);
	}
}

/** Creates a budget, and only creates: a category that has one is refused (#1561). */
export async function saveBudget(userId: string, input: SaveBudgetInput): Promise<void> {
	if (input.month && !isValidMonth(input.month)) throw error(400, m.budgets_error_invalid_month());

	const currency = await totalsCurrency(userId);
	const limitCents = parseBudgetAmountCents(input.limit, currency);
	const categoryName = normalizeBudgetCategoryName(input.category);
	if (limitCents === null) throw error(400, m.budgets_error_invalid_amount());
	if (!categoryName) throw error(400, m.budgets_error_invalid_category());
	const carry = parseCarry(input.carry);

	await writeBudgetOn(userId, categoryName, (tx, held) =>
		tx.monthlyBudget.create({
			data: { ...newBudgetRow(held, limitCents, currency, carry), userId },
			select: { id: true }
		})
	);
}

/** What a new budget stores, for the page and the API (#1731). */
export function newBudgetRow(
	categoryName: string,
	amountCents: number,
	currency: Denomination,
	carry: boolean | undefined
) {
	return {
		...inTotalsCurrency(currency),
		categoryName,
		categoryNameKey: computeNameKey(categoryName),
		amountCents,
		carryFromMonth: carryFromMonthFor(carry, null, { ...currency, categoryName, amountCents })
	};
}

/** A limit of « Fill from history », on a category found before its amount was worked out. */
export interface BudgetLimit {
	categoryId: string;
	categoryName: string;
	limitCents: number;
	/** The limit it replaces, as the member was shown it. */
	currentCents: number | null;
}

/**
 * Writes the limits of « Fill from history » (#1522), in the base: the one save that may replace a
 * limit, because its screen shows the current one beside the proposal. The stored carry answer is
 * kept. All of them or none, and none when a category was renamed or deleted since it was found
 * (#1837), or its limit saved in another tab: the member was shown something else.
 */
export async function saveBudgetLimits(
	userId: string,
	limits: readonly BudgetLimit[],
	currency: Denomination
): Promise<void> {
	await withMemberLock(userId, async (tx) => {
		for (const { categoryId, categoryName, limitCents, currentCents } of limits) {
			const held = await heldCategoryName(tx, userId, categoryId, categoryName);
			if (held !== categoryName) throw error(400, m.budgets_prefill_error_changed());
			// Saving onto a budget that already exists under this folded name is an edit of it.
			const existing = await tx.monthlyBudget.findFirst({
				where: { userId, categoryNameKey: computeNameKey(categoryName) },
				select: {
					carryFromMonth: true,
					amountCents: true,
					categoryName: true,
					currency: true,
					exponent: true
				}
			});
			if ((existing?.amountCents ?? null) !== currentCents) {
				throw error(400, m.budgets_prefill_error_changed());
			}
			await upsertBudgetByFoldedName(
				tx,
				userId,
				categoryName,
				limitCents,
				currency,
				carryFromMonthFor(undefined, existing, {
					...currency,
					categoryName,
					amountCents: limitCents
				})
			);
		}
	});
}

export async function readMonthlyBudgets(
	userId: string,
	month: string = getCurrentMonth(),
	/** Where the spend behind a carry comes from, for a page that has already read it. */
	readSpending = readSpendingByMonth
): Promise<MonthlyBudgetRecord[]> {
	// A budget's limit is compared with spend in the totals currency, so a budget in another
	// currency is left out and counted (`countLeftOutBudgets`), never compared at 1:1 (#313).
	const currency = await totalsCurrency(userId);
	const budgets = await prisma.monthlyBudget.findMany({
		where: { userId, ...inTotalsCurrency(currency) },
		orderBy: { categoryName: 'asc' }
	});
	const carried = await readCarriedCents(userId, budgets, month, currency, readSpending);

	return budgets.map((budget, index) => ({
		id: budget.id,
		categoryName: budget.categoryName,
		amountCents: budget.amountCents,
		// A start the carry would ignore reads as off, so no reader builds a range from it.
		carryFromMonth: carryStart(budget),
		carriedCents: carried[index],
		availableCents: budget.amountCents + carried[index],
		createdAt: budget.createdAt.toISOString(),
		updatedAt: budget.updatedAt.toISOString()
	}));
}

export async function deleteBudget(
	userId: string,
	budgetId: string,
	client: TransactionClient = prisma
): Promise<void> {
	if (!normalizeId(budgetId)) throw error(400, m.budgets_error_invalid_amount());

	const result = await client.monthlyBudget.deleteMany({
		where: { id: budgetId, userId }
	});
	if (result.count === 0) {
		logReferenceRefused(userId, 'budget');
		throw error(404, m.budgets_error_not_found());
	}
}

export async function updateBudget(
	userId: string,
	budgetId: string,
	input: SaveBudgetInput
): Promise<void> {
	if (!normalizeId(budgetId)) throw error(400, m.budgets_error_invalid_amount());

	const found = await prisma.monthlyBudget.findFirst({
		where: { id: budgetId, userId },
		select: { id: true }
	});
	if (!found) {
		logReferenceRefused(userId, 'budget');
		throw error(404, m.budgets_error_not_found());
	}

	const currency = await totalsCurrency(userId);
	const categoryName = normalizeBudgetCategoryName(input.category);
	const amountCents = parseBudgetAmountCents(input.limit, currency);
	if (!categoryName) throw error(400, m.budgets_error_invalid_category());
	if (amountCents === null) throw error(400, m.budgets_error_invalid_amount());
	const carry = parseCarry(input.carry);

	await writeBudgetOn(userId, categoryName, async (tx, held) => {
		// Read here, under the lock: a rename of its category moves the budget too.
		const existing = await tx.monthlyBudget.findFirst({ where: { id: budgetId, userId } });
		// authz-exempt: this member's own row a moment ago, deleted since.
		if (!existing) throw error(404, m.budgets_error_not_found());
		const carryFromMonth = carryFromMonthFor(carry, existing, {
			...currency,
			categoryName: held,
			amountCents
		});
		// The same row moves, never a merge: a category that has a budget of its own is refused (#1561).
		const categoryNameKey = computeNameKey(held);
		const moved =
			computeNameKey(existing.categoryName) === categoryNameKey
				? {}
				: { categoryName: held, categoryNameKey };
		await tx.monthlyBudget.updateMany({
			where: { id: budgetId, userId },
			data: { ...inTotalsCurrency(currency), ...moved, amountCents, carryFromMonth }
		});
	});
}

export async function readBudgetCategoryOptions(userId: string): Promise<string[]> {
	const [categories, manualCategories] = await Promise.all([
		prisma.category.findMany({
			where: { userId },
			orderBy: { name: 'asc' },
			select: { name: true }
		}),
		readManualCategoryNames(userId)
	]);

	return [
		...new Set([
			...categories.map((item) => item.name),
			...manualCategories.filter((name) => name !== '')
		])
	].sort((left, right) => left.localeCompare(right, 'fr'));
}

/**
 * Every spelling a member's transactions are pinned to, asked of the database as distinct values: with
 * `distinct`, Prisma reads one row per pinned transaction and compares them itself (#1907).
 *
 * MariaDB's own comparison ignores case, accents and trailing spaces, so there the bytes and the
 * length are compared: « Food » and « food » stay two spellings, as on the other engines.
 */
async function readManualCategoryNames(userId: string): Promise<string[]> {
	const rows = await prisma.$queryRaw<{ name: string }[]>(
		resolveDatabaseProvider(process.env) === 'mysql'
			? Prisma.sql`
				select distinct \`manualCategory\` collate utf8mb4_bin as name,
					char_length(\`manualCategory\`) as size
				from \`Transaction\`
				where \`userId\` = ${userId} and \`manualCategory\` is not null
				order by name, size`
			: Prisma.sql`
				select distinct "manualCategory" as name
				from "Transaction"
				where "userId" = ${userId} and "manualCategory" is not null
				order by name`
	);
	return rows.map(({ name }) => name);
}

/**
 * Get-or-create for a budget, matching on the folded category name.
 *
 * One `upsert` on the key: a budget saved on "courses" has to land on the row already held by
 * "Courses", because the two are one category for every reader of this table. The caller holds the
 * member's lock, so no other save inserts its own row meanwhile.
 *
 * `categoryName` is only written on creation, so an existing budget keeps the spelling it was
 * created with while its amount is updated.
 */
async function upsertBudgetByFoldedName(
	tx: TransactionClient,
	userId: string,
	categoryName: string,
	amountCents: number,
	denomination: Denomination,
	carryFromMonth: string | null
): Promise<{ id: string }> {
	const categoryNameKey = computeNameKey(categoryName);

	return tx.monthlyBudget.upsert({
		where: { userId_categoryNameKey: { userId, categoryNameKey } },
		// The denomination on BOTH branches (#313): the amount was typed in the application's
		// currency, and a budget restored in another currency is hidden from /budgets, so an
		// update that kept its currency stored the member's limit as GBP where nobody sees it.
		update: { ...inTotalsCurrency(denomination), amountCents, carryFromMonth },
		create: {
			...inTotalsCurrency(denomination),
			userId,
			categoryName,
			categoryNameKey,
			amountCents,
			carryFromMonth
		},
		select: { id: true }
	});
}

/**
 * Idempotent upsert of the implicit manual-entry bucket — never overwrites an existing link.
 *
 * Retried on a concurrent insert for the reason in server/database/upsert.ts: this runs on the
 * very first manual transaction a user creates, and two submissions arriving together would
 * otherwise have one of them fail on the unique constraint.
 */
export async function ensureManualAccount(userId: string) {
	const base = await totalsCurrency(userId);
	return withConcurrentWriteRetry(() =>
		prisma.account.upsert({
			where: {
				userId_name_source: {
					userId,
					name: MANUAL_ACCOUNT_NAME,
					source: 'manual'
				}
			},
			update: {},
			// Created in the member's base (#1451); it moves only while empty (`setBaseCurrency`), and
			// every manual transaction is denominated by it.
			create: {
				...inTotalsCurrency(base),
				userId,
				name: MANUAL_ACCOUNT_NAME,
				nameKey: computeNameKey(MANUAL_ACCOUNT_NAME),
				source: 'manual'
			}
		})
	);
}

/** Read-only lookup: unlike ensureManualAccount, never creates the bucket as a side effect. */
export async function findManualAccount(userId: string): Promise<{
	id: string;
	netWorthAccountId: string | null;
	currency: string;
	exponent: number;
} | null> {
	return prisma.account.findUnique({
		where: {
			userId_name_source: {
				userId,
				name: MANUAL_ACCOUNT_NAME,
				source: 'manual'
			}
		},
		select: { id: true, netWorthAccountId: true, currency: true, exponent: true }
	});
}

/**
 * Read at the totals pair's exponent: a budget is written in the totals currency (#313, #1451).
 * The upper bound is the manual one, enforced by the parser itself.
 */
export function parseBudgetAmountCents(value: string, denomination: Denomination): number | null {
	const amountCents = parseManualAmountCents(value, denomination);
	if (amountCents === null || amountCents <= 0) return null;

	return amountCents;
}

/**
 * The checkbox, against a closed allow list: `CheckboxField` always posts `true` or `false`.
 * Not posted at all (an older form, a script) is no answer, so the stored state stands. Anything
 * else is refused, never read as either answer.
 */
function parseCarry(value: string | undefined): boolean | undefined {
	if (value === undefined || value === '') return undefined;
	if (value === 'true') return true;
	if (value === 'false') return false;
	throw error(400, m.budgets_error_generic());
}

/** What a limit means: an amount, in a currency at an exponent, for a category. */
type BudgetIdentity = Denomination & { amountCents: number; categoryName: string };

/**
 * The start month a save writes. Unticked forgets it; ticked keeps it while the budget stays the
 * same budget. A new limit, currency or category restarts it now: the carry reads today's limit and
 * category for every past month, so keeping the old start would rewrite what those months left.
 */
export function carryFromMonthFor(
	carry: boolean | undefined,
	stored: (BudgetIdentity & { carryFromMonth: string | null }) | null,
	next: BudgetIdentity
): string | null {
	const kept = stored?.carryFromMonth ?? null;
	if (carry === false || (carry === undefined && kept === null)) return null;
	const sameBudget =
		stored !== null &&
		stored.amountCents === next.amountCents &&
		stored.currency === next.currency &&
		stored.exponent === next.exponent &&
		computeNameKey(stored.categoryName) === computeNameKey(next.categoryName);
	return sameBudget && kept !== null ? kept : getCurrentMonth();
}

/**
 * What each budget carries into `month` (#1456), aligned with `budgets`. One spend read from the
 * earliest ticked month, none when no budget is ticked. Spend is read as `/budgets` reads the
 * current month: totals currency, expense kind, attributed by `allocateByCategory`.
 */
async function readCarriedCents(
	userId: string,
	budgets: Array<{ categoryName: string; amountCents: number; carryFromMonth: string | null }>,
	month: string,
	currency: Denomination,
	readSpending = readSpendingByMonth
): Promise<number[]> {
	const earliest = carriedSince(budgets, month);
	if (!earliest) return budgets.map(() => 0);
	const byMonth = await readSpending(
		userId,
		new Date(`${earliest}-01T00:00:00.000Z`),
		new Date(`${month}-01T00:00:00.000Z`),
		currency
	);
	return budgets.map((budget) => {
		const start = carryStart(budget);
		if (!start) return 0;
		// Folded once per month that has spend, not once per month walked: a restored start can sit
		// centuries back, and the walk itself is then only map reads.
		const spent = new Map(
			[...byMonth].map(([past, spending]) => [past, spentCentsFor(spending, budget.categoryName)])
		);
		return carriedCents(budget.amountCents, start, month, (past) => spent.get(past) ?? 0);
	});
}

/**
 * The first month a carry into `month` reads spend from, or null when it reads none (#1456). A
 * page counting the foreign rows behind its figures widens to it (#1495): a row left out there
 * changes the carried amount.
 */
export function carriedSince(
	budgets: ReadonlyArray<{ carryFromMonth: string | null }>,
	month: string
): string | null {
	// Carried only into months that have begun: a custom range may name 9999-12, and a carry into
	// the future would read nothing it could not read today while looping thousands of months.
	if (!isValidMonth(month) || month > getCurrentMonth()) return null;
	const starts = budgets
		.map(carryStart)
		.filter((start): start is string => start !== null && start < month);
	return starts.length === 0 ? null : starts.reduce((a, b) => (a < b ? a : b));
}

/** `carriedSince` over the member's budgets in the base, for a page that does not read them. */
export async function readCarriedSince(
	userId: string,
	currency: Denomination,
	month: string
): Promise<string | null> {
	const budgets = await prisma.monthlyBudget.findMany({
		where: { userId, ...inTotalsCurrency(currency) },
		select: { carryFromMonth: true }
	});
	return carriedSince(budgets, month);
}

/**
 * The member's budgets in a currency other than the base (#1478): kept after a base change, listed
 * apart on /budgets in their own pair, never compared with spend (#1453 R3). Editing one rewrites it
 * in the base (`updateBudget`), which is how it moves.
 */
export async function readOtherCurrencyBudgets(userId: string, currency: Denomination) {
	const rows = await prisma.monthlyBudget.findMany({
		where: { AND: [{ userId }, { NOT: inTotalsCurrency(currency) }] },
		orderBy: { categoryName: 'asc' }
	});
	// Rebuilt: a row from the extended client carries a symbol key, which a load cannot return.
	return rows.map(({ id, categoryName, amountCents, currency, exponent }) => ({
		id,
		categoryName,
		amountCents,
		currency,
		exponent
	}));
}

/** A stored start the server can read a range from, or null: anything else reads as off. */
function carryStart(budget: { carryFromMonth: string | null }): string | null {
	return budget.carryFromMonth && isStorableMonth(budget.carryFromMonth)
		? budget.carryFromMonth
		: null;
}

export function normalizeBudgetCategoryName(value: string): string {
	const normalized = value.trim().replace(/\s+/g, ' ');
	if (
		!normalized ||
		normalized.length > MAX_BUDGET_CATEGORY_LENGTH ||
		/[<>\p{Cc}]/u.test(normalized)
	) {
		return '';
	}
	if (normalized === UNCLASSIFIED_CATEGORY) throw error(400, m.categories_error_reserved_name());

	return normalized;
}

function getNextMonthStart(month: string): Date {
	const [year, monthNumber] = month.split('-').map(Number);
	return new Date(Date.UTC(year, monthNumber, 1));
}

function isValidMonth(value: string): boolean {
	if (!MONTH_PATTERN.test(value)) return false;
	const month = Number(value.slice(5, 7));
	return month >= 1 && month <= 12;
}

/**
 * Expense spend per UTC month (`YYYY-MM`) and category over `[from, to)`, KEYED BY THE FOLDED CATEGORY
 * NAME.
 *
 * The fold is not decoration. `manualCategory` is free text a user types, so "Transport" and
 * "transport" reach this map as two effective categories while every other reader in the app —
 * `buildCategoryNatureMap`, `shouldCountTransactionInBudget`, the `nameKey` columns — treats them
 * as one name. Keyed raw, this map under-reported /budgets by exactly the parts spelled
 * differently from the budget: 70,00 € shown against 74,50 € on the dashboard for the same budget
 * in the same month, and 0,00 € against 27,00 € for Transport. Folding here merges them, and
 * `spentCentsFor` below is the only supported way to read the result, and it is now a CONSTRAINT
 * rather than a convention: the return type is `CategorySpending`, whose key type is a brand no
 * caller can construct, so `spending.get(rawName)` does not compile.
 *
 * THAT WAS A COMMENT UNTIL IT WASN'T. Review flagged the plain `Map<string, number>` as "a
 * convention, not a type-level constraint — nothing stops a future caller writing
 * `spending.get(rawName)`". The very next new caller did exactly that: a db-smoke test written on a
 * parallel branch asserted `spendingByCategory.get('ParamLimit')`, passed on its own branch where
 * the key was still raw, and failed only once the two branches met — `expected undefined to be
 * 1704450`, a runtime surprise in a file about something else entirely. With the brand it would
 * have been a compile error naming that line.
 *
 * It asks for the kind through `transactionKindWhere`, the same predicate /transactions uses.
 * It used to select `type: 'expense'` directly, and it was the only money read in the app that
 * did: every other one resolves the kind through getTransactionKind and falls back to the SIGN
 * when `type` is null, so a negative transaction with no stored type counted as an expense
 * everywhere else and was invisible here (#201). The predicate stays in SQL rather than moving
 * to a JS filter, because `transactionKindWhere` already expresses the fallback as a
 * where-clause and totals.db-smoke.ts asserts it agrees with the JS resolution over the full
 * type x sign matrix on all three engines.
 *
 * It attributes through `allocateByCategory` rather than through `allocationsOf`, and that is the
 * one place in the app where the two differ. It asks only WHERE THE MONEY WENT: it selects neither
 * the identity columns a Transaction needs nor the nature mappings, and it uses no nature. Going
 * through the full allocation would mean an extra query and inventing a Transaction to throw away.
 * The remainder rule is the same function in both paths, which is the property that matters.
 */
export async function readSpendingByMonth(
	userId: string,
	from: Date,
	to: Date,
	currency: Denomination
): Promise<Map<string, CategorySpending>> {
	return (await readSpendingAndCoverage(userId, from, to, currency)).byMonth;
}

/** `readSpendingByMonth`, with what it did with the rows in another currency (#1453). */
export async function readSpendingAndCoverage(
	userId: string,
	from: Date,
	to: Date,
	currency: Denomination
): Promise<{ byMonth: Map<string, CategorySpending>; coverage: Coverage }> {
	const date = { gte: from, lt: to };
	// The kind is a function of `type` AND `amountCents`, not a predicate on one column, which is why
	// it cannot be written inline here. `transactionKindWhere` is the proven SQL twin of the JS
	// resolution (totals.ts), and ANDing it rather than spreading it keeps its `OR` from colliding
	// with anything beside it.
	const read = await collectAllTransactions(
		{ AND: [{ userId, date }, transactionKindWhere('expense')] },
		{
			id: true,
			date: true,
			amountCents: true,
			currency: true,
			exponent: true,
			manualCategory: true,
			categoryId: true
		},
		{ batchSize: ROWS_PER_READ }
	);
	const resolved = await withCategoriesAndSplits(userId, date, read);
	// In the base (#1453): each row converted at its date, a row with no rate left out. The carry
	// reads past months through here too, so a carried amount converts the same way.
	const { rows, coverage } = await convertRows(userId, resolved, currency);

	const byMonth = new Map<string, Map<FoldedCategoryKey, number>>();
	for (const tx of rows) {
		const month = tx.date.toISOString().slice(0, 7);
		const allocated = allocateByCategory(
			{ category: getEffectiveCategory(tx), amountCents: tx.amountCents },
			tx.splits.map((split) => ({
				category: split.category.name,
				amountCents: split.amountCents
			}))
		);
		for (const entry of allocated) {
			addSpending(byMonth, month, entry.category, entry.amountCents);
		}
	}
	return { byMonth, coverage };
}

function addSpending(
	byMonth: Map<string, Map<FoldedCategoryKey, number>>,
	month: string,
	category: string,
	amountCents: number
): void {
	const spending = byMonth.get(month) ?? new Map<FoldedCategoryKey, number>();
	byMonth.set(month, spending);
	const key = normalizeForMatch(category) as FoldedCategoryKey;
	spending.set(key, (spending.get(key) ?? 0) + Math.abs(amountCents));
}

/**
 * A category name that has been through `normalizeForMatch`.
 *
 * The `unique symbol` member is never present at runtime — it exists so that no caller can produce a
 * value of this type by writing a string literal, which is what turns "read it through
 * `spentCentsFor`" from a docstring into something the compiler enforces. `normalizeForMatch`'s
 * output is asserted into it in exactly two places, both in this file, both on the same expression.
 */
declare const FOLDED_CATEGORY_KEY: unique symbol;
export type FoldedCategoryKey = string & { readonly [FOLDED_CATEGORY_KEY]: true };

/** One month of `readSpendingByMonth`: folded keys, read through `spentCentsFor` and nothing else. */
export type CategorySpending = ReadonlyMap<FoldedCategoryKey, number>;

/**
 * The ONLY supported read of a `CategorySpending`.
 *
 * It exists because the defect it closes was invisible at the call site: a `Map<string, number>`
 * says nothing about its key convention, so `/budgets` looked up with a raw `budget.categoryName`
 * and silently got 0 for every category whose spelling differed from the transactions' by a case
 * or an accent. Folding here CALLS `normalizeForMatch` rather than restating it, so the lookup and
 * the accumulation above can only ever fold the same way.
 */
export function spentCentsFor(spending: CategorySpending, categoryName: string): number {
	return spending.get(normalizeForMatch(categoryName) as FoldedCategoryKey) ?? 0;
}
