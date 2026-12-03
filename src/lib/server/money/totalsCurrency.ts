import type { Prisma } from '../database/types.ts';
import { prisma } from '$lib/server/db';
import { DEFAULT_CURRENCY } from '$lib/domain/money';
import { mergeLeftOut, type LeftOut } from '$lib/domain/leftOut';

/**
 * The one currency a member's totals are in (#313).
 *
 * THE GUARD SITS AT THE READ, NOT AT THE SUM. #313 counted 25 sites that add money across accounts;
 * guarding each sum would leave the 26th to whoever writes it. Instead every read that FEEDS a
 * total asks for rows in this currency only (`inTotalsCurrency`), so every sum downstream sees one
 * currency by construction, and the rows it did not ask for are counted (`countLeftOut*`) for the
 * page's notice. Never converted, never added at 1:1 (ruling #746 R3).
 *
 * Async and per member on purpose: C2 (#1451) gives each member a base currency, and swaps this
 * body for a read of it without touching a caller. Until then it is the application default.
 */
export async function totalsCurrency(userId: string): Promise<string> {
	void userId;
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
