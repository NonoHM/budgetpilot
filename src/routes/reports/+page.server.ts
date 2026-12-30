import {
	getPreviousMonthRange,
	parseDateRange,
	serializePeriodParams
} from '$lib/server/date-range';
import { requireUser } from '$lib/server/auth';
import { readDashboardDataForRange } from '$lib/server/budget/dashboard';
import { readCategoryColors } from '$lib/server/categories/colors';
import { prisma } from '$lib/server/db';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { buildPeriodReport } from '$lib/server/reports/monthly';
import {
	countViewCoverage,
	readTransactionsForRange,
	REPORT_VIEWS,
	reportMonthsRange,
	type ReportView
} from '$lib/server/reports/read';
import { buildIncomeExpenseByMonth, reportMonths } from '$lib/domain/incomeExpenseByMonth';
import { buildCashFlowSankey } from '$lib/domain/cashFlowSankey';
import { loadCashFlowForecast, toDisplayCashFlowForecast } from '$lib/server/forecast';
import { FORECAST_DAYS_COOKIE, parseForecastDays } from '$lib/domain/lookAhead';
import { NOTHING_FOREIGN } from '$lib/server/money/conversion';
import type { PageServerLoad } from './$types';

function parseReportView(raw: string | null): ReportView {
	return REPORT_VIEWS.find((view) => view === raw) ?? 'period';
}

export const load: PageServerLoad = async ({ cookies, locals, url }) => {
	const user = requireUser(locals.user);
	// Independent of the period selector, like the dashboard's insights.
	const forecastDays = parseForecastDays(cookies.get(FORECAST_DAYS_COOKIE));
	const view = parseReportView(url.searchParams.get('view'));
	const period = parseDateRange(url.searchParams);
	const previousPeriod = getPreviousMonthRange(period);
	const todayIso = new Date().toISOString().slice(0, 10);
	const months = reportMonths(todayIso);
	const currency = await totalsCurrency(user.id);
	const bars = reportMonthsRange(months);
	const [dashboardData, previous, categories, cashFlowForecast, lastMonths] = await Promise.all([
		readDashboardDataForRange(user.id, period),
		previousPeriod
			? readTransactionsForRange(user.id, previousPeriod.from, previousPeriod.to)
			: Promise.resolve({ transactions: [], allocations: [], coverage: NOTHING_FOREIGN }),
		prisma.category.findMany({
			where: { userId: user.id },
			select: { name: true }
		}),
		loadCashFlowForecast(user.id, forecastDays).then(toDisplayCashFlowForecast),
		// #418: the chart's own thirteen months, independent of the selected period.
		readTransactionsForRange(user.id, bars.from, bars.to)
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
	// #1584: what the figures of the view on screen left out, and nothing else. A comparison that is
	// not drawn is on screen nowhere, so its rows are not counted.
	const coverage = await countViewCoverage(user.id, currency, view, {
		period: [period, ...(previousReport && previousPeriod ? [previousPeriod] : [])],
		monthly: [bars]
	});

	return {
		categoryColors: await readCategoryColors(user.id),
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
		forecastDays,
		...coverage
	};
};

function getDayCount(from: Date, to: Date): number {
	return Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));
}
