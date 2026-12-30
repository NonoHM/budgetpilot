import { BILLS_DAYS_COOKIE, parseBillsDays } from '$lib/domain/lookAhead';
import { isFlowDirection, signedByDirection } from '$lib/domain/forecast';
import { userFacingErrorMessage } from '$lib/server/errors';
import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { countedInIncomeAndExpense, splitIndicatorsByTransactionId } from '$lib/domain/allocation';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import {
	createManualTransaction,
	findManualAccount,
	getCurrentMonth,
	readAccountTransactionSpan,
	readCarriedSince
} from '$lib/server/budget/dashboard';
import { dashboardBlocks } from '$lib/domain/dashboardLayout';
import { transactionKindWhere } from '$lib/server/transactions/where';
import { logSensitiveCreate } from '$lib/server/logging/data';
import { parseDateRange } from '$lib/server/date-range';
import { readDashboardPeriodData } from '$lib/server/dashboard/periodData';
import { readMemberDashboardLayout, saveMemberDashboardLayout } from '$lib/server/dashboard/layout';
import { loadTodos } from '$lib/server/dashboard/todo';
import { analyzeTransactionNatures } from '$lib/server/transactions/nature';
import { readSavingsGoals } from '$lib/server/savings-goals/service';
import { loadCashFlowForecast, toDisplayCashFlowForecast } from '$lib/server/forecast';
import { getRemainingDaysInMonthUtc } from '$lib/domain/forecast';
import {
	computeDetectionLookbackStart,
	loadUpcomingBillsWidget
} from '$lib/server/upcoming-bills/service';
import { detectionEndExclusive } from '$lib/domain/forecast';
import { insightsWindowEnd, insightsWindowStart } from '$lib/server/dashboard/insights';
import { loadLinkedAccountNames } from '$lib/server/transactions/transferPairs';
import {
	countLeftOutBudgets,
	countLeftOutSchedules,
	countForeignForecastAnchors,
	countForeignTransactions,
	totalsCurrency
} from '$lib/server/money/totalsCurrency';
import { mergeLeftOut, NOTHING_LEFT_OUT } from '$lib/domain/leftOut';
import { mergeCoverage } from '$lib/server/money/conversion';
import type { PageServerLoad } from './$types';

/** Mirrors MAX_ALERTS in server/dashboard/insights.ts — the dashboard widget stays terse. */
const MAX_DASHBOARD_GOALS = 2;

export const load: PageServerLoad = async ({ cookies, locals, url }) => {
	const user = requireUser(locals.user);
	const period = parseDateRange(url.searchParams);
	const periodData = await readDashboardPeriodData(user.id, period);
	const { transactions, allocations, budgets, summary, budgetSummaryAvailable } = periodData;
	const recent = transactions.slice(0, 10);
	const currency = await totalsCurrency(user.id);
	const now = new Date();
	const todayIso = now.toISOString().slice(0, 10);
	// #1495: the budget card and alerts carry spend from this month on, read for the current month,
	// which covers a past period's carry too.
	const currentMonth = getCurrentMonth();
	const carrySince = await readCarriedSince(user.id, currency, currentMonth);
	const [
		todos,
		categories,
		savingsGoals,
		cashFlowForecast,
		upcomingBills,
		accountSpan,
		linkedAccounts,
		leftOutTransactions,
		leftOutBudgets,
		leftOutAnchors,
		leftOutSchedules,
		manualAccount,
		dashboardLayout
	] = await Promise.all([
		loadTodos(user.id, now),
		prisma.category.findMany({
			where: { userId: user.id },
			orderBy: { name: 'asc' },
			select: { name: true }
		}),
		readSavingsGoals(user.id),
		loadCashFlowForecast(user.id, getRemainingDaysInMonthUtc(new Date()), {
			withMonthEndRange: true
		}).then(toDisplayCashFlowForecast),
		// Its OWN `readDashboardDataForRange` over a 12-month lookback — the widget does NOT ride
		// the forecast's query, as the plan's note S3 claimed. This is the third independent
		// full-year transaction read of a dashboard load. All three run concurrently here, so
		// latency and correctness are unaffected; the sharing simply does not exist, and a future
		// consolidation starts by knowing that.
		loadUpcomingBillsWidget(user.id, parseBillsDays(cookies.get(BILLS_DAYS_COOKIE))),
		// UNCONDITIONAL, and that is the decision worth defending rather than re-deriving: it
		// joins six already-concurrent queries here at no serial cost, whereas running it only
		// when the period turned out empty would add a second round trip to exactly the case
		// that needs it. Nothing else on this payload can answer "does this account have any
		// transactions at all" — every other read is period-scoped or lookback-scoped.
		readAccountTransactionSpan(user.id),
		// #1226: a linked leg is out of the tiles but still a row in the recent card, so it names
		// its partner's account, as /transactions does.
		loadLinkedAccountNames(
			user.id,
			recent.map((transaction) => transaction.id)
		),
		// #313: the period's figures are in the totals currency; these are the rows they left out.
		// Every range a figure on this page reads: the period (tiles, budgets, recent card), the
		// detector's twelve-month window (forecast, bills widget, changed charge), and the months
		// the insights compare. OR, so a gap between a past period and the window is not counted.
		countForeignTransactions(
			user.id,
			{
				OR: [
					{ date: { gte: period.from, lt: period.to } },
					{
						date: { gte: computeDetectionLookbackStart(now), lt: detectionEndExclusive(todayIso) }
					},
					{ date: { gte: insightsWindowStart(now), lt: insightsWindowEnd(now) } },
					...(carrySince
						? [
								{
									AND: [
										transactionKindWhere('expense'),
										{
											date: {
												gte: new Date(`${carrySince}-01T00:00:00.000Z`),
												lt: new Date(`${currentMonth}-01T00:00:00.000Z`)
											}
										}
									]
								}
							]
						: [])
				]
			},
			currency
		),
		budgetSummaryAvailable
			? countLeftOutBudgets(user.id, currency)
			: Promise.resolve(NOTHING_LEFT_OUT),
		countForeignForecastAnchors(user.id, currency, now),
		countLeftOutSchedules(user.id, currency),
		// #1451: a manual entry is written in the manual bucket's pair, which a base change leaves
		// as it was; the bucket does not exist before the first entry, which is then in the base.
		findManualAccount(user.id),
		readMemberDashboardLayout(user.id)
	]);
	// Computed once over the period's allocations, not per row: `recentTransactions` only ever
	// looks up the first 10, but the map itself is built from the whole set exactly once.
	const recentSplitIndicators = splitIndicatorsByTransactionId(allocations);
	const counted = countedInIncomeAndExpense(allocations);

	return {
		// The Periode panel's presets are a pure function of "today", which is a parameter rather
		// than a clock read inside the preset module: a preset that read the wall clock could not be
		// tested at a boundary. /transactions resolves it the same way, in its own load.
		todayIso: new Date().toISOString().slice(0, 10),
		categoryOptions: categories.map((c) => c.name),
		month: period.budgetMonth,
		period,
		budgetSummaryAvailable,
		transactions,
		budgets,
		summary,
		// Same set as the income and expense tiles above it (#212, #1580). Rows, not allocations:
		// a split row marked « Transfer » drops one allocation per part.
		natureAnalysis: analyzeTransactionNatures(counted),
		transfersLeftOutCount:
			new Set(allocations.map((a) => a.transactionId)).size -
			new Set(counted.map((a) => a.transactionId)).size,
		// Parent-shaped, like the identity view it's sliced from — never re-ranked or relabelled
		// from a répartition's parts (same OD-3 posture as reports/monthly.ts's largestExpenses).
		// `splitIndicator` only flags that a répartition exists; `null` for an unsplit row.
		recentTransactions: recent.map((transaction) => ({
			...transaction,
			splitIndicator: recentSplitIndicators.get(transaction.id) ?? null,
			linkedAccount: linkedAccounts.get(transaction.id) ?? null
		})),
		todos,
		dashboardLayout,
		savingsGoals: savingsGoals.slice(0, MAX_DASHBOARD_GOALS),
		savingsGoalsOverflowCount: Math.max(0, savingsGoals.length - MAX_DASHBOARD_GOALS),
		cashFlowForecast,
		upcomingBills,
		accountSpan,
		...mergeCoverage(
			leftOutTransactions,
			{ converted: NOTHING_LEFT_OUT, leftOut: mergeLeftOut(leftOutBudgets, leftOutSchedules) },
			leftOutAnchors
		),
		manualEntryCurrency: manualAccount?.currency ?? currency.currency
	};
};

export const actions: Actions = {
	saveLayout: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const layout = dashboardBlocks.parse(getFormValue(await request.formData(), 'layout'));
		if (!layout) return fail(400, { saveLayoutError: true });
		await saveMemberDashboardLayout(user.id, layout);
		return { saveLayoutSuccess: true };
	},

	createTransaction: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		// No type, no write: an amount alone would be stored as income.
		const direction = getFormValue(formData, 'direction');
		if (!isFlowDirection(direction)) {
			return fail(400, { createTransactionError: m.scheduled_error_choice() });
		}
		const amount = signedByDirection(direction, getFormValue(formData, 'amount'));
		if (amount === null) {
			return fail(400, { createTransactionError: m.dashboard_error_amount_signed() });
		}

		try {
			await createManualTransaction(user.id, {
				date: getFormValue(formData, 'date'),
				label: getFormValue(formData, 'label'),
				amount,
				category: getFormValue(formData, 'category'),
				note: getFormValue(formData, 'note')
			});
			logSensitiveCreate(user.id, 'create_transaction');
		} catch (caught) {
			return fail(400, { createTransactionError: getErrorMessage(caught) });
		}

		return { createTransactionSuccess: true };
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

function getErrorMessage(caught: unknown): string {
	return userFacingErrorMessage(caught, m.dashboard_error_generic());
}
