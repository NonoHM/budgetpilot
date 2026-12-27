import type { Prisma } from '../database/types.ts';
import { prisma } from '$lib/server/db';
import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { DEFAULT_DENOMINATION, type Denomination } from '$lib/domain/money';
import { denominationOf } from '$lib/domain/currencies';
import { mergeLeftOut, type LeftOut } from '$lib/domain/leftOut';
import { convertBalances, convertRows, type Coverage } from './conversion';
import { collectAllTransactions } from '$lib/server/transactions/batch';

/**
 * The one currency a member's totals are in (#313).
 *
 * The guard sits at the READ, not at each sum: every read that feeds a total returns its rows in
 * this currency (`convertRows`, #1453: converted at their date, or left out without a rate), so no
 * sum downstream can add two, and the page counts both (`countForeign*`). Never added at 1:1
 * (#746). A budget is in the base only and is never converted (`countLeftOutBudgets`).
 *
 * The member's base currency (#1451), as the PAIR every total compares: the same code at another
 * exponent is another unit. The exponent comes from the ISO 4217 table, the one every new row in
 * the base is written with. A stored code the table does not list cannot be written (its two
 * writers are `setBaseCurrency` and the restore, #1483, both held to the table), so the default is
 * only the column's own default, read through.
 */
export async function totalsCurrency(
	userId: string,
	/** The transaction of a write that must see the base it holds still (#1731). */
	client: Pick<typeof prisma, 'user'> = prisma
): Promise<Denomination> {
	const member = await client.user.findUnique({
		where: { id: userId },
		select: { baseCurrency: true }
	});
	return (member && denominationOf(member.baseCurrency)) ?? DEFAULT_DENOMINATION;
}

/** The stored name of the implicit manual-entry bucket (`ensureManualAccount`), never displayed. */
export const MANUAL_ACCOUNT_NAME = 'Compte manuel';

/**
 * The settings writer of `User.baseCurrency` (the restore is the other, #1483). The posted code is a claim, validated positively against
 * the ISO 4217 table and refused otherwise, never stored as posted. Converts nothing: rows in the
 * old base are converted at their date or left out and counted (#1452, #1453).
 *
 * The manual bucket follows while it holds no entry (#1478), so the next manual entry is written
 * in the new base; one holding entries keeps its pair, since each entry is denominated by it.
 */
export async function setBaseCurrency(userId: string, code: string): Promise<Denomination> {
	const denomination = denominationOf(code);
	if (!denomination) throw error(400, m.money_error_currency_not_listed());
	await prisma.$transaction([
		prisma.user.update({
			where: { id: userId },
			data: { baseCurrency: denomination.currency }
		}),
		prisma.account.updateMany({
			where: { userId, name: MANUAL_ACCOUNT_NAME, source: 'manual', transactions: { none: {} } },
			data: inTotalsCurrency(denomination)
		})
	]);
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
 * Transactions matching `where` in another currency, as a total over `where` treated them:
 * converted at their date or left out without a rate. The same predicate as the read
 * (`convertRows`), so a figure and its notice cannot disagree about a row. Scoped to `userId` here,
 * not by trusting the caller's `where`: a counter that forgot it would show every member's rows.
 */
export async function countForeignTransactions(
	userId: string,
	where: Prisma.TransactionWhereInput,
	denomination: Denomination
): Promise<Coverage> {
	// Batched, so no read is unbounded however many foreign rows a member holds.
	const rows = await collectAllTransactions(
		{ AND: [{ userId }, where, notInTotalsCurrency(denomination)] },
		{ date: true, currency: true, exponent: true, amountCents: true }
	);
	return (await convertRows(userId, rows, denomination)).coverage;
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
 * Scheduled declarations in another currency (#1495 item 4): read in the base only, as a budget is,
 * so one in an old base leaves the forecast and the bills. Counted where those are shown.
 */
export async function countLeftOutSchedules(
	userId: string,
	denomination: Denomination
): Promise<LeftOut> {
	const groups = await prisma.scheduledTransaction.groupBy({
		by: ['currency'],
		where: { AND: [{ userId }, notInTotalsCurrency(denomination)] },
		_count: { _all: true }
	});
	return toLeftOut(groups);
}

/**
 * Checking accounts in another currency, as the cash-flow forecast's starting balance treated them
 * (`resolveStartingBalance` converts at today's rate through the same `convertBalances`). Counted
 * where the forecast is shown.
 */
export async function countForeignForecastAnchors(
	userId: string,
	denomination: Denomination,
	today: Date
): Promise<Coverage> {
	const accounts = await prisma.netWorthAccount.findMany({
		where: {
			AND: [{ userId, deletedAt: null, type: 'checking' }, notInTotalsCurrency(denomination)]
		},
		select: { currency: true, exponent: true, balanceCents: true }
	});
	return (await convertBalances(userId, accounts, denomination, today)).coverage;
}
