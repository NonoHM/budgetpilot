import { detectionEndExclusive } from '$lib/domain/forecast';
import type { MonthIncomeExpense, ReportMonth } from '$lib/domain/incomeExpenseByMonth';
import { NOTHING_LEFT_OUT } from '$lib/domain/leftOut';
import { sameDenomination, type Denomination } from '$lib/domain/money';
import type { TransactionKind } from '$lib/domain/transaction';
import {
	readDashboardDataForRange,
	shareDashboardReads,
	type DashboardData
} from '$lib/server/budget/dashboard';
import { loadCashFlowForecast, type CashFlowForecast } from '$lib/server/forecast';
import { toNullableMinorUnits } from '$lib/server/database/minorUnits';
import type { Prisma } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import {
	convertRows,
	mergeCoverage,
	NOTHING_FOREIGN,
	type Coverage
} from '$lib/server/money/conversion';
import {
	countForeignForecastAnchors,
	countLeftOutSchedules,
	inTotalsCurrency,
	totalsCurrency
} from '$lib/server/money/totalsCurrency';
import { collectAllTransactions } from '$lib/server/transactions/batch';
import { resolveTransactionType } from '$lib/server/transactions/totals';
import { computeDetectionLookbackStart } from '$lib/server/upcoming-bills/service';

/** What /reports and the API read for a report (#1799), so that both show the same figures. */

/** The /reports views, a closed list: anything else in `?view=` reads as the period view. */
export const REPORT_VIEWS = ['period', 'monthly', 'forecast'] as const;
export type ReportView = (typeof REPORT_VIEWS)[number];
/** The days `months` cover, the last one excluded. */
export function reportMonthsRange(months: readonly ReportMonth[]): { from: Date; to: Date } {
	return {
		from: new Date(`${months[0].from}T00:00:00.000Z`),
		to: new Date(Date.parse(`${months[months.length - 1].to}T00:00:00.000Z`) + 86_400_000)
	};
}

/**
 * One range of the member's rows, with what it did with other currencies: the dashboard's read, so
 * the two screens cannot map a row differently.
 */
export function readTransactionsForRange(
	userId: string,
	from: Date,
	to: Date
): Promise<DashboardData> {
	return readDashboardDataForRange(userId, {
		from,
		to,
		budgetMonth: from.toISOString().slice(0, 7)
	});
}

/**
 * `countedInIncomeAndExpense` as a predicate: neither a leg of a linked transfer nor a row marked
 * « Transfer ». `views.db-smoke.ts` holds the two together on every engine.
 */
const COUNTED_IN_INCOME_AND_EXPENSE: Prisma.TransactionWhereInput = {
	transferPairId: null,
	OR: [{ natureManual: null }, { natureManual: { not: 'transfer' } }]
};

/**
 * Income and expenses of each month (#418), and what they did with other currencies.
 *
 * Added up by the database, a day and a sign at a time, so a year of a long history comes back as a
 * few hundred sums instead of a hundred thousand rows (#1907). One sign at a time, like
 * `tallyTransactions`: rows of one kind can be stored with either. Parts need no reading, since they
 * add up to their row, and every part has its row's kind.
 *
 * Rows in another currency are converted one by one, at their own date, as everywhere else. They
 * are read only when the sums show there are some.
 */
export async function readIncomeExpenseByMonth(
	userId: string,
	months: readonly ReportMonth[]
): Promise<{ months: MonthIncomeExpense[]; coverage: Coverage }> {
	const { from, to } = reportMonthsRange(months);
	const currency = await totalsCurrency(userId);
	const inRange = { userId, date: { gte: from, lt: to } };
	const foreign = { NOT: inTotalsCurrency(currency) };
	const bySign = (amountCents: { gte: 0 } | { lt: 0 }) =>
		prisma.transaction.groupBy({
			by: ['date', 'type', 'currency', 'exponent'],
			// A transfer in another currency too: the notice counts every row it left out.
			where: { AND: [inRange, { amountCents }, { OR: [COUNTED_IN_INCOME_AND_EXPENSE, foreign] }] },
			_sum: { amountCents: true }
		});
	const [positive, negative] = await Promise.all([bySign({ gte: 0 }), bySign({ lt: 0 })]);

	const totals = new Map<string, { incomeCents: number; expenseCents: number }>();
	for (const { month } of months) totals.set(month, { incomeCents: 0, expenseCents: 0 });
	const add = (date: Date, kind: TransactionKind, cents: number) => {
		const month = totals.get(date.toISOString().slice(0, 7));
		if (month) month[`${kind}Cents`] += cents;
	};
	let hasForeign = false;
	for (const [sign, groups] of [
		[1, positive],
		[-1, negative]
	] as const) {
		for (const group of groups) {
			if (!sameDenomination(group, currency)) {
				hasForeign = true;
				continue;
			}
			const sum = toNullableMinorUnits(group._sum.amountCents, 'Transaction.amountCents') ?? 0;
			add(group.date, resolveTransactionType({ type: group.type, amountCents: sign }), sign * sum);
		}
	}

	let coverage = NOTHING_FOREIGN;
	if (hasForeign) {
		const read = await collectAllTransactions(
			{ AND: [inRange, foreign] },
			{
				date: true,
				amountCents: true,
				currency: true,
				exponent: true,
				type: true,
				natureManual: true,
				transferPairId: true
			}
		);
		const converted = await convertRows(userId, read, currency);
		coverage = converted.coverage;
		for (const row of converted.rows) {
			if (row.transferPairId !== null || row.natureManual === 'transfer') continue;
			add(row.date, resolveTransactionType(row), Math.abs(row.amountCents));
		}
	}

	return { months: months.map((month) => ({ ...month, ...totals.get(month.month)! })), coverage };
}

/** The forecast, and what its figures did with other currencies: its twelve months of rows, the
 *  checking balances and the declarations (#1584). One read serves both. */
export async function readForecastWithCoverage(
	userId: string,
	currency: Denomination,
	horizonDays: number
): Promise<{ forecast: CashFlowForecast; coverage: Coverage }> {
	const now = new Date();
	const shared = shareDashboardReads(userId, {
		from: computeDetectionLookbackStart(now),
		to: detectionEndExclusive(now.toISOString().slice(0, 10))
	});
	const [forecast, rows, anchors, schedules] = await Promise.all([
		loadCashFlowForecast(userId, horizonDays, { readRange: shared.readRange }),
		shared.coverage(),
		countForeignForecastAnchors(userId, currency, now),
		countLeftOutSchedules(userId, currency)
	]);
	return {
		forecast,
		coverage: mergeCoverage(rows, { converted: NOTHING_LEFT_OUT, leftOut: schedules }, anchors)
	};
}
