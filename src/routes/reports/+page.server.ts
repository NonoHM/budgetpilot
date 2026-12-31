import {
	getComparison,
	parseDateRange,
	serializePeriodParams,
	type DateRange
} from '$lib/server/date-range';
import { requireUser } from '$lib/server/auth';
import { readCategoryColors } from '$lib/server/categories/colors';
import { mergeCoverage } from '$lib/server/money/conversion';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { buildPeriodReport } from '$lib/server/reports/monthly';
import {
	readForecastWithCoverage,
	readIncomeExpenseByMonth,
	readTransactionsForRange,
	REPORT_VIEWS,
	type ReportView
} from '$lib/server/reports/read';
import { reportMonths } from '$lib/domain/incomeExpenseByMonth';
import { buildCashFlowSankey } from '$lib/domain/cashFlowSankey';
import { toDisplayCashFlowForecast, type CashFlowForecastView } from '$lib/server/forecast';
import { FORECAST_DAYS_COOKIE, parseForecastDays } from '$lib/domain/lookAhead';
import type { PageServerLoad } from './$types';

function parseReportView(raw: string | null): ReportView {
	return REPORT_VIEWS.find((view) => view === raw) ?? 'period';
}

export const load: PageServerLoad = async ({ cookies, locals, url }) => {
	const user = requireUser(locals.user);
	const forecastDays = parseForecastDays(cookies.get(FORECAST_DAYS_COOKIE));
	const view = parseReportView(url.searchParams.get('view'));
	const now = new Date();
	const period = parseDateRange(url.searchParams, now);
	const todayIso = now.toISOString().slice(0, 10);
	// Only the view on screen is read (#1907): each is its own page load, and a long history makes
	// the other two seconds of work nobody sees. They get empty figures.
	const [periodView, monthlyView, forecastView, categoryColors] = await Promise.all([
		view === 'period' ? readPeriodView(user.id, period, now) : null,
		view === 'monthly' ? readMonthlyView(user.id, todayIso) : null,
		view === 'forecast' ? readForecastView(user.id, forecastDays) : null,
		readCategoryColors(user.id)
	]);

	return {
		categoryColors,
		// The Periode panel's presets are a pure function of "today", which is a parameter rather
		// than a clock read inside the preset module: a preset that read the wall clock could not be
		// tested at a boundary. /transactions resolves it the same way, in its own load.
		todayIso,
		view,
		period,
		periodQuery: serializePeriodParams(period),
		report: periodView?.report ?? buildPeriodReport([], [], period.label),
		// #190: the same period allocations as `report`, so the two cannot disagree.
		cashFlow: buildCashFlowSankey(periodView?.allocations ?? []),
		cashFlowForecast: forecastView?.cashFlowForecast ?? NO_FORECAST,
		incomeExpenseByMonth: monthlyView?.incomeExpenseByMonth ?? [],
		forecastDays,
		// #1584: what the figures of the view on screen left out, and nothing else.
		...(periodView ?? monthlyView ?? forecastView)!.coverage
	};
};

const NO_FORECAST: CashFlowForecastView = {
	hasBalanceAnchor: false,
	days: [],
	todayIndex: 0,
	flows: [],
	emptyState: 'none-detected'
};

async function readPeriodView(userId: string, period: DateRange, now: Date) {
	const comparison = getComparison(period, now);
	const [read, compared] = await Promise.all([
		readTransactionsForRange(userId, period.from, period.to),
		comparison && readTransactionsForRange(userId, comparison.previous.from, comparison.previous.to)
	]);
	// #1453: a comparison is drawn only when neither period left a row out for want of a rate. A
	// rate that exists for one period and not the other would otherwise read as a change in spend.
	const drawn =
		comparison &&
		compared &&
		compared.transactions.length > 0 &&
		compared.coverage.leftOut.count === 0 &&
		read.coverage.leftOut.count === 0;
	const previousReport = drawn
		? buildPeriodReport(compared.transactions, compared.allocations, comparison.previous.label)
		: undefined;

	return {
		allocations: read.allocations,
		report: buildPeriodReport(read.transactions, read.allocations, period.label, previousReport, {
			// All-time: the epoch lower bound would inflate the day count (~20k days) and crush
			// the per-day average — fall back to the span actually covered by transactions.
			dayCount: period.key === 'all-time' ? undefined : getDayCount(period.from, period.to),
			comparedThrough: comparison?.lastDay
		}),
		// A comparison that is not drawn is on screen nowhere, so its rows are not counted.
		coverage: drawn ? mergeCoverage(read.coverage, compared.coverage) : read.coverage
	};
}

/** #418: the chart's own thirteen months, independent of the selected period. */
async function readMonthlyView(userId: string, todayIso: string) {
	const { months, coverage } = await readIncomeExpenseByMonth(userId, reportMonths(todayIso));
	return { incomeExpenseByMonth: months, coverage };
}

/** Independent of the period selector, like the dashboard's insights. */
async function readForecastView(userId: string, days: number) {
	const { forecast, coverage } = await readForecastWithCoverage(
		userId,
		await totalsCurrency(userId),
		days
	);
	return { cashFlowForecast: toDisplayCashFlowForecast(forecast), coverage };
}

function getDayCount(from: Date, to: Date): number {
	return Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));
}
