import { isStatementAccount } from '$lib/domain/account';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { rescaleMinorUnits, type Denomination } from '$lib/domain/money';
import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
import {
	applyKindSign,
	getTransactionKind,
	isStorableIsoDate,
	validateTransaction,
	type Transaction,
	type TransactionSource
} from '$lib/domain/transaction';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { exactMinorUnits } from '$lib/server/database/minorUnits';
import { isTransientWriteConflict, withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { utcDay } from '$lib/server/money/conversion';
import { logReferenceRefused } from '$lib/server/logging/authz';
import {
	logSensitiveCreate,
	logSensitiveDelete,
	logSensitiveUpdate
} from '$lib/server/logging/data';
import { SUMMARY_ROWS } from '$lib/domain/paging';
import { displayAccountName } from './projection';
import { flushReceiptRemovals, lockMember, queueReceiptFiles } from '$lib/server/receipts/removals';
import { balanceWindow, dayAfter } from './statementLock';

/**
 * An account's statement balance against the sum of its transactions (#187).
 *
 * The first statement records the starting balance: whatever makes the rows sum to it. That is what
 * the account held before its first row only if no row is missing or doubled, so it is shown. Every
 * later one is compared, and accepted only when the difference is zero. A difference writes nothing, unless the member closes it with an
 * adjustment (`adjustGap`): one row added or taken away, never a change to an amount already there.
 *
 * The only writer of the four statement columns beside the restore. Whether the rows STILL sum to
 * the last statement is computed on each read, never stored.
 */

const SELECT = {
	id: true,
	name: true,
	nameKey: true,
	source: true,
	institution: true,
	currency: true,
	exponent: true,
	openingDate: true,
	openingBalanceCents: true,
	statementDate: true,
	statementBalanceCents: true,
	syncedBalanceDate: true,
	syncedBalanceCents: true
} as const;

const NO_STATEMENT = {
	openingDate: null,
	openingBalanceCents: null,
	statementDate: null,
	statementBalanceCents: null
};

export interface DatedBalance {
	date: string;
	balanceCents: number;
}

export interface Reconciliation extends Denomination {
	id: string;
	displayName: string;
	/** Worked out from the first statement, so a wrong one is only ever noticed by being shown. */
	openingCents: number | null;
	/** `differenceCents` is statement minus transactions, null when they cannot be summed. */
	last: (DatedBalance & { differenceCents: number | null }) | null;
	synced: DatedBalance | null;
}

export interface GapRow extends Denomination {
	id: string;
	date: string;
	label: string;
	/** Signed by its direction. */
	amountCents: number;
}

/** The adjustments that may already stand for a difference: see `standingAdjustments`. */
export interface StandingAdjustments {
	ids: string[];
	/** The only one whose removal closes the whole difference. */
	removable: Pick<GapRow, 'id' | 'date' | 'amountCents'> | null;
}

export interface StatementGap {
	status: 'gap';
	date: string;
	statementCents: number;
	computedCents: number;
	/** Statement minus transactions. */
	differenceCents: number;
	/** The part already there at the last statement. Null when it cannot be computed. */
	earlierDifferenceCents: number | null;
	/** Whether one row could close it: see `adjustmentFor`. */
	adjustable: boolean;
	standing: StandingAdjustments | null;
	since: string;
	/** The first day of the rows: with `date`, the period the transactions screen is filtered on. */
	from: string;
	/** Of the whole period; `rows` holds the newest ones only. */
	rowCount: number;
	rows: GapRow[];
}

export type StatementRefusal =
	| 'not-found'
	| 'date'
	| 'date-future'
	| 'date-before-last'
	| 'balance'
	| 'other-currency'
	| 'not-adjustable'
	| 'conflict';

type Refused = { status: 'refused'; reason: StatementRefusal };

export type StatementResult =
	{ status: 'started' } | { status: 'matched' } | StatementGap | Refused;

export type AdjustmentResult =
	| { status: 'adjusted'; transactionId: string }
	| { status: 'removed' }
	| { status: 'matched' }
	| Refused;

type Tx = Parameters<Parameters<(typeof prisma)['$transaction']>[0]>[0];
/** What reads the rows: the client, or the transaction that is about to add one. */
type Reader = Pick<Tx, 'transaction'>;
/** What reads and records a statement: the client, or a transaction of the caller's (#1802). */
type Store = Pick<Tx, 'transaction' | 'account'>;

interface Statement {
	openingDate: Date;
	openingBalanceCents: number;
	statementDate: Date;
	statementBalanceCents: number;
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const startOfDay = (date: string) => new Date(`${date}T00:00:00.000Z`);

/** The UTC midnight of a posted day, or null when it is not one every engine stores. */
export function parseStatementDate(value: string): Date | null {
	return isStorableIsoDate(value) ? startOfDay(value) : null;
}

async function findAccount(userId: string, accountId: string, db: Store = prisma) {
	const account = await db.account.findFirst({
		where: { id: accountId, userId },
		select: SELECT
	});
	return account && isStatementAccount(account) ? account : null;
}

function statementOf(account: { [K in keyof Statement]: Statement[K] | null }): Statement | null {
	const { openingDate, openingBalanceCents, statementDate, statementBalanceCents } = account;
	if (
		openingDate === null ||
		openingBalanceCents === null ||
		statementDate === null ||
		statementBalanceCents === null
	)
		return null;
	return { openingDate, openingBalanceCents, statementDate, statementBalanceCents };
}

/**
 * The signed sum of an account's rows from `from` to the end of `through`, or null when a row is in
 * another currency or the sum is not exact: a total never adds two units.
 *
 * Grouped by the stored sign as well as the type, because an import stores a magnitude and a
 * hand-typed row a signed amount: within one group every row has one direction, so
 * `applyKindSign` on the group's sum is `applyKindSign` on each row. Whole transactions, never
 * their splits.
 */
async function sumRows(
	db: Reader,
	userId: string,
	accountId: string,
	denomination: Denomination,
	through: Date,
	from?: Date
): Promise<number | null> {
	const groups = (
		await Promise.all(
			[{ gte: 0 }, { lt: 0 }].map((amountCents) =>
				db.transaction.groupBy({
					by: ['type', 'currency', 'exponent'],
					where: { userId, accountId, date: balanceWindow(from, through), amountCents },
					_sum: { amountCents: true }
				})
			)
		)
	).flat();

	let total = 0;
	for (const { type, currency, exponent, _sum } of groups) {
		const amountCents = exactMinorUnits(_sum.amountCents ?? 0);
		if (amountCents === null) return null;
		if (currency !== denomination.currency) return null;
		const rescaled = rescaleMinorUnits(amountCents, exponent, denomination.exponent);
		if (rescaled === null) return null;
		total += applyKindSign(rescaled, getTransactionKind({ amountCents, type }));
	}
	return exactMinorUnits(total);
}

/** What the rows say the account held at the end of `through`, or null when they cannot say. */
async function computedBalance(
	db: Reader,
	userId: string,
	account: Denomination & { id: string },
	statement: Statement,
	through: Date
): Promise<number | null> {
	const sum = await sumRows(db, userId, account.id, account, through, statement.openingDate);
	return sum === null ? null : exactMinorUnits(statement.openingBalanceCents + sum);
}

/** The last statement and whether the rows still sum to it, or null when there is none. */
export async function readLastStatement(
	userId: string,
	account: Denomination & { id: string } & { [K in keyof Statement]: Statement[K] | null }
): Promise<Reconciliation['last']> {
	const statement = statementOf(account);
	if (!statement) return null;
	const computed = await computedBalance(
		prisma,
		userId,
		account,
		statement,
		statement.statementDate
	);
	return {
		date: isoDay(statement.statementDate),
		balanceCents: statement.statementBalanceCents,
		differenceCents: computed === null ? null : statement.statementBalanceCents - computed
	};
}

export async function readReconciliation(input: {
	userId: string;
	accountId: string;
}): Promise<Reconciliation | null> {
	const account = await findAccount(input.userId, input.accountId);
	if (!account) {
		logReferenceRefused(input.userId, 'account');
		return null;
	}
	return {
		id: account.id,
		displayName: displayAccountName(account),
		currency: account.currency,
		exponent: account.exponent,
		openingCents: account.openingBalanceCents,
		last: await readLastStatement(input.userId, account),
		synced:
			account.syncedBalanceDate && account.syncedBalanceCents !== null
				? { date: isoDay(account.syncedBalanceDate), balanceCents: account.syncedBalanceCents }
				: null
	};
}

/** `date` and `balance` as the form posts them: both are claims, checked in `readStated`. */
interface Stated {
	userId: string;
	accountId: string;
	date: string;
	balance: string;
	/** Off for the API (#1802): `85.001` is a decimal number there, never 85,001. */
	allowThousandsSeparator?: boolean;
}

async function readStated({ userId, accountId, ...input }: Stated, db: Store = prisma) {
	const account = await findAccount(userId, accountId, db);
	if (!account) {
		logReferenceRefused(userId, 'account');
		return refused('not-found');
	}
	const date = parseStatementDate(input.date);
	if (!date) return refused('date');
	if (date > new Date()) return refused('date-future');
	const statementCents = parseNetWorthBalanceCents(
		input.balance,
		account,
		input.allowThousandsSeparator
	);
	if (statementCents === null) return refused('balance');
	const last = statementOf(account);
	if (last && date < last.statementDate) return refused('date-before-last');
	return { status: 'read' as const, account, last, date, statementCents };
}

export async function stateBalance(input: Stated): Promise<StatementResult> {
	const result = await stateBalanceWithin(prisma, input);
	if (result.status === 'started' || result.status === 'matched') {
		logSensitiveUpdate(input.userId, 'reconcile_account');
	}
	return result;
}

/** The same on the caller's client, who logs what it recorded once that is committed. */
export async function stateBalanceWithin(db: Store, input: Stated): Promise<StatementResult> {
	const { userId, accountId } = input;
	const stated = await readStated(input, db);
	if (stated.status === 'refused') return stated;
	const { account, last, date, statementCents } = stated;

	if (!last) {
		const sum = await sumRows(db, userId, accountId, account, date);
		if (sum === null) return refused('other-currency');
		const openingBalanceCents = exactMinorUnits(statementCents - sum);
		if (openingBalanceCents === null) return refused('balance');
		const earliest = await db.transaction.findFirst({
			where: { userId, accountId, date: { lt: dayAfter(date) } },
			orderBy: { date: 'asc' },
			select: { date: true }
		});
		return write(db, userId, account, 'started', {
			openingDate: earliest ? utcDay(earliest.date) : dayAfter(date),
			openingBalanceCents,
			statementDate: date,
			statementBalanceCents: statementCents
		});
	}

	const computedCents = await computedBalance(db, userId, account, last, date);
	if (computedCents === null) return refused('other-currency');
	if (computedCents === statementCents) {
		return write(db, userId, account, 'matched', {
			...last,
			statementDate: date,
			statementBalanceCents: statementCents
		});
	}
	return readGap(db, userId, account, last, date, statementCents, computedCents);
}

function refused(reason: StatementRefusal): Refused {
	return { status: 'refused', reason };
}

type FoundAccount = NonNullable<Awaited<ReturnType<typeof findAccount>>>;

/** The account, only while it still holds the four statement columns that were read. */
const asRead = (userId: string, read: FoundAccount) => ({
	id: read.id,
	userId,
	openingDate: read.openingDate,
	openingBalanceCents: read.openingBalanceCents,
	statementDate: read.statementDate,
	statementBalanceCents: read.statementBalanceCents
});

/**
 * Writes the four columns together, only over the four that were read: a concurrent statement or
 * start over is refused rather than half overwritten.
 */
async function write(
	db: Store,
	userId: string,
	read: FoundAccount,
	status: 'started' | 'matched',
	data: Statement
): Promise<StatementResult> {
	const { count } = await db.account.updateMany({
		where: asRead(userId, read),
		data
	});
	return count === 0 ? refused('conflict') : { status };
}

/**
 * The row that would close a difference, or null when none can: dated before the starting balance it
 * would stay outside the sum, and its amount is held to the rule every hand-typed row meets.
 */
function adjustmentFor(
	account: FoundAccount,
	last: Statement,
	date: Date,
	differenceCents: number,
	label: string
): Transaction | null {
	if (date < last.openingDate) return null;
	const row: Transaction = {
		id: 'pending',
		date: isoDay(date),
		label,
		amountCents: differenceCents,
		type: getTransactionKind({ amountCents: differenceCents }),
		category: UNCLASSIFIED_CATEGORY,
		source: 'adjustment'
	};
	return validateTransaction(row, account).ok ? row : null;
}

/**
 * The part of a difference that was already there at the last statement, and the adjustments
 * against it, null when there is none.
 *
 * A last statement that no longer balances may mean that the money an adjustment stood for came in,
 * or that the duplicate it made up for was deleted. A second adjustment would then balance too, but
 * count one payment twice as spending and once as income. It may as well mean something else, and no
 * column says which: so the member is shown these adjustments and chooses, and nothing is concluded
 * here. While the last statement still balances, an opposite amount proves nothing.
 */
async function standingAdjustments(
	db: Reader,
	userId: string,
	account: FoundAccount,
	last: Statement,
	differenceCents: number
): Promise<{ earlierDifferenceCents: number | null; standing: StandingAdjustments | null }> {
	const computed = await computedBalance(db, userId, account, last, last.statementDate);
	const earlierDifferenceCents = computed === null ? null : last.statementBalanceCents - computed;
	if (!earlierDifferenceCents) return { earlierDifferenceCents, standing: null };

	const rows = await db.transaction.findMany({
		where: {
			userId,
			accountId: account.id,
			source: 'adjustment' satisfies TransactionSource,
			amountCents: earlierDifferenceCents > 0 ? { lt: 0 } : { gt: 0 },
			date: balanceWindow(last.openingDate, last.statementDate)
		},
		orderBy: [{ date: 'asc' }, { id: 'asc' }],
		select: { id: true, date: true, amountCents: true }
	});
	if (rows.length === 0) return { earlierDifferenceCents, standing: null };
	const exact =
		earlierDifferenceCents === differenceCents
			? rows.filter(({ amountCents }) => amountCents === -differenceCents)
			: [];
	const [only] = exact;
	return {
		earlierDifferenceCents,
		standing: {
			ids: rows.map(({ id }) => id),
			removable:
				exact.length === 1
					? { id: only.id, date: isoDay(only.date), amountCents: only.amountCents }
					: null
		}
	};
}

/**
 * Closes the difference the member was shown and records the statement, by adding the one row that
 * makes the transactions sum to it, or by removing `removeId`, an adjustment no longer needed.
 *
 * `differenceCents` is what the member was shown, so it is only compared: when another difference is
 * read here the rows moved in between, and neither a transaction nor the statement is written.
 *
 * ONCE, whatever is clicked twice. The balance is read AFTER the write on the account has taken its
 * row lock, so a second request sees what the first one did, finds no difference and answers
 * `matched`. The guard on the four columns cannot do that alone: a statement stated again on its own
 * day writes the values already there. An import does not take that lock: a row it adds meanwhile
 * shows as a difference on the next read, like any late row.
 */
export async function adjustGap(
	input: Stated & { differenceCents: number | null; label: string; removeId?: string | null }
): Promise<AdjustmentResult> {
	const result = await tryAdjustGap(input);
	// Another request recorded a statement in between. Read again once: the second of two clicks is
	// then answered by what the first one did.
	const settled = result === 'moved' ? await tryAdjustGap(input) : result;
	return settled === 'moved' ? refused('conflict') : settled;
}

async function tryAdjustGap(
	input: Parameters<typeof adjustGap>[0]
): Promise<AdjustmentResult | 'moved'> {
	const { userId, accountId, differenceCents, removeId } = input;
	const stated = await readStated(input);
	if (stated.status === 'refused') return stated;
	const { account, last, date, statementCents } = stated;
	if (!last || !differenceCents) return refused('conflict');

	const row = adjustmentFor(account, last, date, differenceCents, input.label);
	if (!removeId && !row) return refused('not-adjustable');
	const category = removeId ? null : await resolveCategoryByName(userId, UNCLASSIFIED_CATEGORY);

	const where = asRead(userId, account);
	const result = await withConcurrentWriteRetry(
		() =>
			prisma.$transaction(async (tx) => {
				// Before anything is read: MySQL would otherwise not see a receipt attached meanwhile to
				// the row removed below, and its file would stay. An added row needs it as well: the
				// net worth writers take the member then the account, and so must this.
				await lockMember(tx, userId);
				const locked = await tx.account.updateMany({
					where,
					data: { openingDate: account.openingDate }
				});
				if (locked.count === 0) return 'moved';

				const computedCents = await computedBalance(tx, userId, account, last, date);
				if (computedCents === null) return refused('other-currency');
				const missingCents = statementCents - computedCents;
				if (missingCents !== 0 && missingCents !== differenceCents) return refused('conflict');

				let closed: AdjustmentResult = { status: 'matched' };
				// Nothing left to close: `removeId` is not read, so a second click on a removal matches too.
				if (missingCents !== 0) {
					if (removeId) {
						const { standing } = await standingAdjustments(tx, userId, account, last, missingCents);
						if (standing?.removable?.id !== removeId) {
							const owned = await tx.transaction.count({ where: { id: removeId, userId } });
							return owned === 0 ? 'unresolved' : refused('conflict');
						}
						await queueReceiptFiles(tx, userId, { id: removeId });
						await tx.transaction.deleteMany({ where: { id: removeId, userId } });
						closed = { status: 'removed' };
					} else {
						if (!row || !category) return refused('conflict');
						const { id } = await tx.transaction.create({
							data: {
								userId,
								accountId,
								categoryId: category.id,
								date,
								label: row.label,
								amountCents: missingCents,
								currency: account.currency,
								exponent: account.exponent,
								type: row.type,
								source: row.source
							},
							select: { id: true }
						});
						closed = { status: 'adjusted', transactionId: id };
					}
				}
				await tx.account.updateMany({
					where,
					data: { statementDate: date, statementBalanceCents: statementCents }
				});
				return closed;
			}),
		isTransientWriteConflict
	);
	if (result === 'unresolved') {
		logReferenceRefused(userId, 'transaction');
		return refused('conflict');
	}
	if (result === 'moved' || result.status === 'refused') return result;
	if (result.status === 'adjusted') logSensitiveCreate(userId, 'create_transaction');
	if (result.status === 'removed') {
		await flushReceiptRemovals();
		logSensitiveDelete(userId, 1, 'delete_transaction');
	}
	logSensitiveUpdate(userId, 'reconcile_account');
	return result;
}

async function readGap(
	db: Store,
	userId: string,
	account: FoundAccount,
	last: Statement,
	date: Date,
	statementCents: number,
	computedCents: number
): Promise<StatementGap> {
	const differenceCents = statementCents - computedCents;
	const where = {
		userId,
		accountId: account.id,
		date: { gte: dayAfter(last.statementDate), lt: dayAfter(date) }
	};
	const [earlier, rowCount, rows] = await Promise.all([
		standingAdjustments(db, userId, account, last, differenceCents),
		db.transaction.count({ where }),
		db.transaction.findMany({
			where,
			orderBy: [{ date: 'desc' }, { id: 'desc' }],
			take: SUMMARY_ROWS,
			select: {
				id: true,
				date: true,
				label: true,
				amountCents: true,
				currency: true,
				exponent: true,
				type: true
			}
		})
	]);
	return {
		status: 'gap',
		date: isoDay(date),
		statementCents,
		computedCents,
		differenceCents,
		...earlier,
		adjustable: adjustmentFor(account, last, date, differenceCents, 'pending') !== null,
		since: isoDay(last.statementDate),
		from: isoDay(where.date.gte),
		rowCount,
		rows: rows.map((row) => ({
			id: row.id,
			date: isoDay(row.date),
			label: row.label,
			amountCents: applyKindSign(row.amountCents, getTransactionKind(row)),
			currency: row.currency,
			exponent: row.exponent
		}))
	};
}

/** Forgets the starting balance and the last statement. No transaction moves. */
export async function startOver(input: { userId: string; accountId: string }): Promise<boolean> {
	const { count } = await prisma.account.updateMany({
		where: { id: input.accountId, userId: input.userId },
		data: NO_STATEMENT
	});
	if (count === 0) {
		logReferenceRefused(input.userId, 'account');
		return false;
	}
	logSensitiveUpdate(input.userId, 'reset_reconciliation');
	return true;
}
