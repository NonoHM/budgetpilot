import type { Prisma } from '../database/types.ts';
import { prisma } from '$lib/server/db';
import { DEFAULT_DENOMINATION, type Denomination } from '$lib/domain/money';
import { mergeLeftOut, type LeftOut } from '$lib/domain/leftOut';

/**
 * The one currency a member's totals are in (#313).
 *
 * The guard sits at the READ, not at each sum: every read that feeds a total asks for this
 * currency only (`inTotalsCurrency`), so no sum downstream can add two, and the rows left out are
 * counted (`countLeftOut*`) for the page's notice. Never converted, never added at 1:1 (#746).
 *
 * Async and per member so #1451 (a base currency per member) changes this body and no caller.
 * A PAIR (#1451): the same code at another exponent is another unit, so a total compares both.
 */
export async function totalsCurrency(_userId: string): Promise<Denomination> {
	return DEFAULT_DENOMINATION;
}

/** The predicate a total's read ANDs in. Same shape on Transaction and MonthlyBudget. */
export function inTotalsCurrency(denomination: Denomination): {
	currency: string;
	exponent: number;
} {
	return { currency: denomination.currency, exponent: denomination.exponent };
}

/** Its complement: the rows a total over the same table left out. */
function notInTotalsCurrency(denomination: Denomination) {
	return { NOT: inTotalsCurrency(denomination) };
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
	denomination: Denomination
): Promise<LeftOut> {
	const groups = await prisma.transaction.groupBy({
		by: ['currency'],
		where: { AND: [{ userId }, where, notInTotalsCurrency(denomination)] },
		_count: { _all: true }
	});
	return toLeftOut(groups);
}

/** Budgets left out of a budget page, for the same reason. */
export async function countLeftOutBudgets(
	userId: string,
	denomination: Denomination
): Promise<LeftOut> {
	const groups = await prisma.monthlyBudget.groupBy({
		by: ['currency'],
		where: { AND: [{ userId }, notInTotalsCurrency(denomination)] },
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
	denomination: Denomination
): Promise<LeftOut> {
	const groups = await prisma.netWorthAccount.groupBy({
		by: ['currency'],
		where: {
			AND: [{ userId, deletedAt: null, type: 'checking' }, notInTotalsCurrency(denomination)]
		},
		_count: { _all: true }
	});
	return toLeftOut(groups);
}
