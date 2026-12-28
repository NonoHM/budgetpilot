import type { CategoryAllocation } from '$lib/domain/allocation';
import { detectionEndExclusive } from '$lib/domain/forecast';
import type { ReportMonth } from '$lib/domain/incomeExpenseByMonth';
import { NOTHING_LEFT_OUT } from '$lib/domain/leftOut';
import type { Denomination } from '$lib/domain/money';
import type { Transaction } from '$lib/domain/transaction';
import { prisma } from '$lib/server/db';
import { convertRows, mergeCoverage, type Coverage } from '$lib/server/money/conversion';
import {
	countForeignForecastAnchors,
	countForeignTransactions,
	countLeftOutSchedules,
	totalsCurrency
} from '$lib/server/money/totalsCurrency';
import { collectAllTransactions } from '$lib/server/transactions/batch';
import {
	buildCategoryNatureMap,
	EFFECTIVE_CATEGORY_SELECT,
	mapTransactionAllocations,
	mapTransactionWithNature
} from '$lib/server/transactions/nature';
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

/** The rows left out of one view's figures, by the counters the other screens use (#313, #1453). */
export async function countViewCoverage(
	userId: string,
	currency: Denomination,
	view: ReportView,
	ranges: Record<'period' | 'monthly', { from: Date; to: Date }[]>
): Promise<Coverage> {
	// OR, not a min..max span, so a gap between a custom period and its comparison is not counted.
	const countIn = (read: { from: Date; to: Date }[]) =>
		countForeignTransactions(
			userId,
			{ OR: read.map(({ from, to }) => ({ date: { gte: from, lt: to } })) },
			currency
		);
	if (view !== 'forecast') return countIn(ranges[view]);

	// The forecast reads its own twelve months, the checking balances and the declarations.
	const now = new Date();
	const [rows, anchors, schedules] = await Promise.all([
		countIn([
			{
				from: computeDetectionLookbackStart(now),
				to: detectionEndExclusive(now.toISOString().slice(0, 10))
			}
		]),
		countForeignForecastAnchors(userId, currency, now),
		countLeftOutSchedules(userId, currency)
	]);
	return mergeCoverage(rows, { converted: NOTHING_LEFT_OUT, leftOut: schedules }, anchors);
}

/**
 * The comparison period's two views, read together.
 *
 * It maps through the SHARED mappers rather than its own copy. It used to have one, which resolved
 * `type` to `undefined` where the dashboard's resolved it from the sign — behaviourally identical,
 * since every consumer goes through getTransactionKind, and exactly the kind of near-copy that
 * stops being identical the moment one of the two learns something the other does not. Adding
 * per-part nature to only one of them was that moment.
 */
export async function readTransactionsForRange(
	userId: string,
	from: Date,
	to: Date
): Promise<{ transactions: Transaction[]; allocations: CategoryAllocation[]; coverage: Coverage }> {
	const mappings = await prisma.categoryNatureMapping.findMany({
		where: { userId },
		orderBy: { categoryName: 'asc' },
		select: { categoryName: true, nature: true }
	});
	const mappingMap = buildCategoryNatureMap(mappings);
	// Batched (see collectAllTransactions/forEachTransactionBatch), not a plain findMany: this
	// select spreads EFFECTIVE_CATEGORY_SELECT, whose `splits` relation Prisma resolves with a
	// second query carrying one host parameter per parent row — a plain findMany 500'd on SQLite
	// once the comparison period held enough transactions. `order: 'asc'` matches this read's
	// previous `orderBy`; every downstream consumer (buildPeriodReport) sums/filters/sorts its own
	// way and does not depend on the order rows arrive in.
	const read = await collectAllTransactions(
		{
			userId,
			date: {
				gte: from,
				lt: to
			}
		},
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
			...EFFECTIVE_CATEGORY_SELECT
		},
		{ order: 'asc' }
	);
	// Summed into the comparison and the month bars: in the base, each row at its date (#1453).
	const { rows: transactions, coverage } = await convertRows(
		userId,
		read,
		await totalsCurrency(userId)
	);

	return {
		transactions: transactions.map((transaction) =>
			mapTransactionWithNature(transaction, mappingMap)
		),
		allocations: transactions.flatMap((transaction) =>
			mapTransactionAllocations(transaction, mappingMap)
		),
		coverage
	};
}
