import type { Prisma } from '../database/types.ts';
import { prisma } from '$lib/server/db';
import { DEFAULT_CURRENCY } from '$lib/domain/money';
import { mergeLeftOut, type LeftOut } from '$lib/domain/leftOut';

/**
 * The one currency a member's totals are in (#313).
 *
 * The guard sits at the READ, not at each sum: every read that feeds a total asks for this
 * currency only (`inTotalsCurrency`), so no sum downstream can add two, and the rows left out are
 * counted (`countLeftOut*`) for the page's notice. Never converted, never added at 1:1 (#746).
 *
 * Async and per member so #1451 (a base currency per member) changes this body and no caller.
 */
export async function totalsCurrency(_userId: string): Promise<string> {
	return DEFAULT_CURRENCY;
}

/** The predicate a total's read ANDs in. Same shape on Transaction and MonthlyBudget. */
export function inTotalsCurrency(currency: string): { currency: string } {
	return { currency };
}

function toLeftOut(groups: ReadonlyArray<{ currency: string; _count: { _all: number } }>): LeftOut {
	return mergeLeftOut(
		...groups.map((group) => ({ count: group._count._all, currencies: [group.currency] }))
	);
}

/**
 * Transactions matching `where` that a total over `where` left out. Scoped to `userId` here, not
 * by trusting the caller's `where`: a counter that forgot it would show every member's currencies.
 */
export async function countLeftOutTransactions(
	userId: string,
	where: Prisma.TransactionWhereInput,
	currency: string
): Promise<LeftOut> {
	const groups = await prisma.transaction.groupBy({
		by: ['currency'],
		where: { AND: [{ userId }, where, { currency: { not: currency } }] },
		_count: { _all: true }
	});
	return toLeftOut(groups);
}

/** Budgets left out of a budget page, for the same reason. */
export async function countLeftOutBudgets(userId: string, currency: string): Promise<LeftOut> {
	const groups = await prisma.monthlyBudget.groupBy({
		by: ['currency'],
		where: { userId, currency: { not: currency } },
		_count: { _all: true }
	});
	return toLeftOut(groups);
}

/**
 * Checking accounts the cash-flow forecast's starting balance left out (`resolveStartingBalance`
 * adds checking accounts in the totals currency only). Counted where the forecast is shown.
 */
export async function countLeftOutForecastAnchors(
	userId: string,
	currency: string
): Promise<LeftOut> {
	const groups = await prisma.netWorthAccount.groupBy({
		by: ['currency'],
		where: { userId, deletedAt: null, type: 'checking', currency: { not: currency } },
		_count: { _all: true }
	});
	return toLeftOut(groups);
}
