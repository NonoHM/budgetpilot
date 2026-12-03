import type { Prisma } from '../database/types.ts';
import { prisma } from '$lib/server/db';
import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { DEFAULT_DENOMINATION, type Denomination } from '$lib/domain/money';
import { denominationOf } from '$lib/domain/currencies';
import { mergeLeftOut, type LeftOut } from '$lib/domain/leftOut';

/**
 * The one currency a member's totals are in (#313).
 *
 * The guard sits at the READ, not at each sum: every read that feeds a total asks for this
 * currency only (`inTotalsCurrency`), so no sum downstream can add two, and the rows left out are
 * counted (`countLeftOut*`) for the page's notice. Never converted, never added at 1:1 (#746).
 *
 * The member's base currency (#1451), as the PAIR every total compares: the same code at another
 * exponent is another unit. The exponent comes from the ISO 4217 table, the one every new row in
 * the base is written with. A stored code the table does not list cannot be written (the one
 * writer is `setBaseCurrency`), so the default is only the column's own default, read through.
 */
export async function totalsCurrency(userId: string): Promise<Denomination> {
	const member = await prisma.user.findUnique({
		where: { id: userId },
		select: { baseCurrency: true }
	});
	return (member && denominationOf(member.baseCurrency)) ?? DEFAULT_DENOMINATION;
}

/**
 * The one writer of `User.baseCurrency`. The posted code is a claim, validated positively against
 * the ISO 4217 table and refused otherwise, never stored as posted. Converts nothing: rows in the
 * old base are left out of every total and counted until rates exist (#1452, #1453).
 */
export async function setBaseCurrency(userId: string, code: string): Promise<Denomination> {
	const denomination = denominationOf(code);
	if (!denomination) throw error(400, m.money_error_currency_not_listed());
	await prisma.user.update({
		where: { id: userId },
		data: { baseCurrency: denomination.currency }
	});
	return denomination;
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
