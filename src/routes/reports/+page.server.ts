import type { Transaction } from '$lib/domain/transaction';
import type { CategoryAllocation } from '$lib/domain/allocation';
import {
	getPreviousMonthRange,
	parseDateRange,
	serializePeriodParams
} from '$lib/server/date-range';
import { requireUser } from '$lib/server/auth';
import { readDashboardDataForRange } from '$lib/server/budget/dashboard';
import { prisma } from '$lib/server/db';
import { collectAllTransactions } from '$lib/server/transactions/batch';
import {
	countForeignForecastAnchors,
	countForeignTransactions,
	totalsCurrency
} from '$lib/server/money/totalsCurrency';
import { buildPeriodReport } from '$lib/server/reports/monthly';
import { buildIncomeExpenseByMonth, reportMonths } from '$lib/domain/incomeExpenseByMonth';
import { buildCashFlowSankey } from '$lib/domain/cashFlowSankey';
import {
	buildCategoryNatureMap,
	EFFECTIVE_CATEGORY_SELECT,
	mapTransactionAllocations,
	mapTransactionWithNature
} from '$lib/server/transactions/nature';
import {
	FORECAST_REPORTS_HORIZON_DAYS,
	FORECAST_REPORTS_HORIZON_MONTHS,
	loadCashFlowForecast,
	toDisplayCashFlowForecast
} from '$lib/server/forecast';
import {
	convertRows,
	mergeCoverage,
	NOTHING_FOREIGN,
	type Coverage
} from '$lib/server/money/conversion';
import type { PageServerLoad } from './$types';

/** The /reports views, a closed list: anything else in `?view=` reads as the period view. */
const REPORT_VIEWS = ['period', 'monthly', 'forecast'] as const;
type ReportView = (typeof REPORT_VIEWS)[number];
function parseReportView(raw: string | null): ReportView {
	return REPORT_VIEWS.find((view) => view === raw) ?? 'period';
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const view = parseReportView(url.searchParams.get('view'));
	const period = parseDateRange(url.searchParams);
	const previousPeriod = getPreviousMonthRange(period);
	const todayIso = new Date().toISOString().slice(0, 10);
	const months = reportMonths(todayIso);
	const currency = await totalsCurrency(user.id);
	const barsFrom = new Date(`${months[0].from}T00:00:00.000Z`);
	const barsTo = new Date(Date.parse(`${months[months.length - 1].to}T00:00:00.000Z`) + 86_400_000);
	const [
		dashboardData,
		previous,
		categories,
		cashFlowForecast,
		lastMonths,
		leftOutTransactions,
		leftOutAnchors
	] = await Promise.all([
		readDashboardDataForRange(user.id, period),
		previousPeriod
			? readTransactionsForRange(user.id, previousPeriod.from, previousPeriod.to)
			: Promise.resolve({ transactions: [], allocations: [], coverage: NOTHING_FOREIGN }),
		prisma.category.findMany({
			where: { userId: user.id },
			select: { name: true }
		}),
		loadCashFlowForecast(user.id, FORECAST_REPORTS_HORIZON_DAYS).then(toDisplayCashFlowForecast),
		// #418: the chart's own thirteen months, independent of the selected period.
		readTransactionsForRange(user.id, barsFrom, barsTo),
		// Every range this page sums: the period, its comparison, and the month bars. OR, not a
		// min..max span, so a gap between a custom period and the bars is not counted.
		countForeignTransactions(
			user.id,
			{
				OR: [
					{ date: { gte: period.from, lt: period.to } },
					...(previousPeriod
						? [{ date: { gte: previousPeriod.from, lt: previousPeriod.to } }]
						: []),
					{ date: { gte: barsFrom, lt: barsTo } }
				]
			},
			currency
		),
		countForeignForecastAnchors(user.id, currency, new Date())
	]);
	const { transactions, allocations } = dashboardData;
	// #1453: a comparison is drawn only when neither period left a row out for want of a rate. A
	// rate that exists for one period and not the other would otherwise read as a change in spend.
	const comparable =
		previous.coverage.leftOut.count === 0 && dashboardData.coverage.leftOut.count === 0;
	const previousReport =
		comparable && previousPeriod && previous.transactions.length > 0
			? buildPeriodReport(previous.transactions, previous.allocations, previousPeriod.label)
			: undefined;

	return {
		// The Periode panel's presets are a pure function of "today", which is a parameter rather
		// than a clock read inside the preset module: a preset that read the wall clock could not be
		// tested at a boundary. /transactions resolves it the same way, in its own load.
		todayIso,
		view,
		month: period.budgetMonth,
		period,
		periodQuery: serializePeriodParams(period),
		report: buildPeriodReport(transactions, allocations, period.label, previousReport, {
			// All-time: the epoch lower bound would inflate the day count (~20k days) and crush
			// the per-day average — fall back to the span actually covered by transactions.
			dayCount: period.key === 'all-time' ? undefined : getDayCount(period.from, period.to)
		}),
		categories,
		cashFlowForecast,
		incomeExpenseByMonth: buildIncomeExpenseByMonth(lastMonths.allocations, months),
		// #190: the same period allocations as `report`, so the two cannot disagree.
		cashFlow: buildCashFlowSankey(allocations),
		forecastHorizonMonths: FORECAST_REPORTS_HORIZON_MONTHS,
		...mergeCoverage(leftOutTransactions, leftOutAnchors)
	};
};

/**
 * The comparison period's two views, read together.
 *
 * It maps through the SHARED mappers rather than its own copy. It used to have one, which resolved
 * `type` to `undefined` where the dashboard's resolved it from the sign — behaviourally identical,
 * since every consumer goes through getTransactionKind, and exactly the kind of near-copy that
 * stops being identical the moment one of the two learns something the other does not. Adding
 * per-part nature to only one of them was that moment.
 */
async function readTransactionsForRange(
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

function getDayCount(from: Date, to: Date): number {
	return Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));
}
