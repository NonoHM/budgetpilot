<script lang="ts">
	import { widestEms } from '$lib/domain/textFit';
	import HeroFigures from '$lib/components/ui/HeroFigures.svelte';
	import LeftOutNotice from '$lib/components/ui/LeftOutNotice.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import { formatCents } from '$lib/money/display';
	import {
		CATEGORY_PALETTE_OTHERS,
		categoryColor,
		NATURE_COLORS,
		hexToBgClass
	} from '$lib/domain/colors';
	import { widthClass } from '$lib/domain/widthClass';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { natureLabel } from '$lib/domain/natureLabels';
	import { takeawayDot, takeawayText as resolveTakeawayText } from '$lib/domain/takeawayLabels';
	import type { Takeaway } from '$lib/server/reports/monthly';
	import type { PageData } from './$types';
	import Button from '$lib/components/Button.svelte';
	import PeriodFilter from '$lib/components/ui/PeriodFilter.svelte';
	import { REPORTING_PERIOD_PRESET_IDS, periodQueryOfRange } from '$lib/domain/periodPresets';
	import DonutChart, { type DonutSegment } from '$lib/components/ui/DonutChart.svelte';
	import { cardBase, pageShell, pageTitle, sectionTitle } from '$lib/styles';
	import Badge from '$lib/components/ui/Badge.svelte';
	import SplitBadge from '$lib/components/splits/SplitBadge.svelte';
	import Tooltip from '$lib/components/ui/Tooltip.svelte';
	import SeeAll from '$lib/components/ui/SeeAll.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import {
		parseTableSort,
		pressedSort,
		sortParam,
		type TableSortRules
	} from '$lib/domain/tableSort';
	import { listHref } from '$lib/navigation/listAddress';
	import { page } from '$app/state';
	import { SUMMARY_ROWS } from '$lib/domain/paging';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import CashFlowForecastChart from '$lib/components/ui/CashFlowForecastChart.svelte';
	import IncomeExpenseByMonthChart from '$lib/components/ui/IncomeExpenseByMonthChart.svelte';
	import CashFlowSankey from '$lib/components/ui/CashFlowSankey.svelte';
	import type { FlowCadence, FlowConfidenceTier } from '$lib/domain/forecast';
	import * as m from '$lib/paraglide/messages';
	import { formatPercent, labelledValue } from '$lib/domain/typography';
	import { apportionPercentages } from '$lib/domain/apportion';
	import { getLocale } from '$lib/paraglide/runtime';
	import { goto, invalidateAll } from '$app/navigation';
	import { FORECAST_DAYS, forecastDaysCookie, parseForecastDays } from '$lib/domain/lookAhead';
	import ChartPeriods from '$lib/components/ui/ChartPeriods.svelte';
	import { resolve } from '$app/paths';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import Icon from '$lib/components/ui/Icon.svelte';

	let { data }: { data: PageData } = $props();

	// #1451: every figure here is a total, in the member's base.
	const baseUnit = $derived(baseDenomination());

	/**
	 * Applying a range from the Periode panel. The same two functions the dashboard uses, so the two
	 * screens cannot spell the same period differently; `date-range.spec.ts` pins the client
	 * serialiser against the server's own for every preset in the set.
	 */
	function applyPeriod(range: { from: string; to: string }) {
		const query = periodQueryOfRange(range, data.todayIso, REPORTING_PERIOD_PRESET_IDS);
		goto(resolve(`/reports?${query}` as `/reports?${string}`));
	}

	/** Clearing goes back to the default period, which is what /reports with no `?period=` shows. */
	function resetPeriod() {
		goto(resolve('/reports'));
	}

	/**
	 * Open whichever period panel is on screen. Both breakpoint chromes are in the DOM at all times,
	 * so picking by `offsetParent` asks which one is actually rendered rather than re-deriving the
	 * breakpoint here, where it would be a second copy of a number that lives in the class list.
	 */
	function openPeriodPanel() {
		const panels = [...document.querySelectorAll<HTMLElement>('[data-period-panel]')];
		const visible = panels.find((panel) => panel.offsetParent !== null) ?? panels[0];
		// Deferred by one task, and the delay is the whole fix rather than a precaution. The panel
		// closes itself on any window click landing outside it, so opening it from inside a click
		// that is STILL BUBBLING opens and then immediately closes it: this CTA's own event reaches
		// the window listener a moment after the programmatic click has set `open`. Measured as a
		// panel that never appeared, with no error anywhere.
		setTimeout(() => visible?.querySelector('button')?.click(), 0);
	}
	const report = $derived(data.report);

	/**
	 * Each short table keeps an order of its own in the address (#1879), the largest first at rest.
	 * The rows are all here, so the server is not asked again.
	 */
	function ordered<Key extends string>(name: string, rules: TableSortRules<Key>) {
		const sort = parseTableSort(page.url.searchParams.get(name), rules);
		return {
			sort,
			way: sort.dir === 'asc' ? 1 : -1,
			href: (key: Key) =>
				listHref(page.url, { [name]: sortParam(pressedSort(sort, key, rules), rules) })
		};
	}
	const BY_AMOUNT: TableSortRules<'amount'> = {
		first: { amount: 'desc' },
		rest: { key: 'amount', dir: 'desc' }
	};
	const BY_TOTAL: TableSortRules<'average' | 'total'> = {
		first: { average: 'desc', total: 'desc' },
		rest: { key: 'total', dir: 'desc' }
	};
	const topSort = $derived(ordered('categories', BY_AMOUNT));
	const largestSort = $derived(ordered('expenses', BY_AMOUNT));
	const recurringSort = $derived(ordered('recurring', BY_TOTAL));
	const flowSort = $derived(ordered('flows', BY_AMOUNT));

	const topCategories = $derived(
		report.topCategories
			.map((category, i) => ({
				...category,
				id: category.category,
				percent: categoryPercents[i]
			}))
			.sort((a, b) => topSort.way * (a.percentageOfExpenses - b.percentageOfExpenses))
	);
	const largestExpenses = $derived(
		report.largestExpenses
			.map((expense, i) => ({ ...expense, id: String(i) }))
			.sort((a, b) => largestSort.way * (Math.abs(a.amountCents) - Math.abs(b.amountCents)))
	);
	const recurringPayments = $derived.by(() => {
		const by = recurringSort.sort.key === 'total' ? 'totalAmountCents' : 'amountCents';
		return report.recurringPayments.toSorted((a, b) => recurringSort.way * (a[by] - b[by]));
	});

	type TopCategory = (typeof topCategories)[number];
	type LargestExpense = (typeof largestExpenses)[number];
	type Recurring = (typeof recurringPayments)[number];
	type Flow = (typeof cashFlowForecast.flows)[number];
	/** These tables are short: the words share the width as they need it, and only they wrap. */
	const words = { width: '' };
	const figure = { width: 'whitespace-nowrap', end: true };
	const categoryColumns: DataColumn<TopCategory>[] = [
		{ key: 'category', label: m.reports_top_categories_table_category(), cell: topName, ...words },
		{
			key: 'count',
			label: m.reports_top_categories_table_transactions(),
			cell: topCount,
			...figure
		},
		{ key: 'amount', label: m.reports_top_categories_table_share(), cell: topShare, ...figure }
	];
	const expenseColumns: DataColumn<LargestExpense>[] = [
		{ key: 'label', label: m.reports_largest_expenses_table_label(), cell: expenseLabel, ...words },
		{
			key: 'category',
			label: m.reports_largest_expenses_table_category(),
			cell: expenseCategory,
			...words
		},
		{
			key: 'amount',
			label: m.reports_largest_expenses_table_amount(),
			cell: expenseAmount,
			...figure
		}
	];
	const recurringColumns: DataColumn<Recurring>[] = [
		{ key: 'label', label: m.reports_recurring_table_label(), cell: recurringLabel, ...words },
		{
			key: 'category',
			label: m.reports_recurring_table_category(),
			cell: recurringCategory,
			...words
		},
		{
			key: 'count',
			label: m.reports_recurring_table_occurrences(),
			cell: recurringCount,
			...figure
		},
		{ key: 'last', label: m.reports_recurring_table_last_date(), cell: recurringLast, ...figure },
		{
			key: 'confidence',
			label: m.reports_recurring_table_confidence(),
			cell: recurringConfidence,
			...figure
		},
		{
			key: 'average',
			label: m.reports_recurring_table_average(),
			cell: recurringAverage,
			...figure
		},
		{ key: 'total', label: m.reports_recurring_table_total(), cell: recurringTotal, ...figure }
	];
	const flowColumns: DataColumn<Flow>[] = [
		{ key: 'label', label: m.reports_forecast_table_label(), cell: flowLabel, ...words },
		{ key: 'category', label: m.reports_forecast_table_category(), cell: flowCategory, ...words },
		{ key: 'cadence', label: m.reports_forecast_table_cadence(), cell: flowCadence, ...figure },
		{
			key: 'confidence',
			label: m.reports_forecast_table_confidence(),
			cell: flowConfidence,
			...figure
		},
		{ key: 'amount', label: m.reports_forecast_table_amount(), cell: flowAmount, ...figure }
	];
	const period = $derived(data.period);
	const cashFlowForecast = $derived(data.cashFlowForecast);

	/** Kept by this browser, which the server reads before it projects. */
	function chooseForecastDays(raw: string): void {
		document.cookie = forecastDaysCookie(parseForecastDays(raw), location.protocol === 'https:');
		void invalidateAll();
	}
	// "Included in the calculation" table: only the flows that actually feed the projection ledger
	// right now (`feedsProjection`, computed server-side from `feedsCashFlowProjection`) — a
	// low-confidence, merely-tentative, or gone-stale flow only ever appears in the Annexes'
	// exhaustive table.
	const includedForecastFlows = $derived(
		cashFlowForecast.flows
			.filter((flow) => flow.feedsProjection)
			.sort(
				(a, b) => flowSort.way * (Math.abs(a.averageAmountCents) - Math.abs(b.averageAmountCents))
			)
	);
	let allFlows = $state(false);
	const shownForecastFlows = $derived(
		allFlows ? includedForecastFlows : includedForecastFlows.slice(0, SUMMARY_ROWS)
	);

	const hasData = $derived(report.transactionCount > 0);
	// The month compared with is named once, under the balance; the two others only give the change.
	const headline = $derived.by(() => {
		const previous = report.previousMonth;
		const change = (deltaCents: number | undefined) =>
			deltaCents === undefined ? undefined : formatDelta(deltaCents);
		const notes = [
			report.savingsRate === null
				? undefined
				: m.reports_savings_rate_note({
						rate: formatPercent(Math.round(report.savingsRate * 100))
					}),
			previous
				? m.reports_delta_vs({
						delta: formatDelta(previous.balanceDeltaCents),
						month: previous.month
					})
				: undefined
		];
		return {
			lead: {
				label: m.reports_kpi_balance(),
				cents: report.balanceCents,
				note: notes.filter(Boolean).join(' · ')
			},
			figures: [
				{
					label: m.reports_kpi_income(),
					cents: report.incomeCents,
					tone: 'in' as const,
					note: change(previous?.incomeDeltaCents)
				},
				{
					label: m.reports_kpi_expense(),
					cents: report.expenseCents,
					tone: 'out' as const,
					note: change(previous?.expenseDeltaCents)
				}
			]
		};
	});
	const view = $derived(data.view);
	const views = $derived([
		{ id: 'period', label: m.reports_view_period() },
		{ id: 'monthly', label: m.reports_view_monthly() },
		{ id: 'forecast', label: m.reports_view_forecast() }
	] as const);
	function viewHref(id: 'period' | 'monthly' | 'forecast') {
		const query = id === 'period' ? data.periodQuery : `${data.periodQuery}&view=${id}`;
		return resolve(`/reports?${query}` as `/reports?${string}`);
	}

	/** From « 1 000 000,00 € » the two tables need a 1280 px screen to stand side by side (#1744). */
	const longExpenses = $derived(
		widestEms(
			report.largestExpenses.map((expense) =>
				formatCents(expense.amountCents, getLocale(), baseUnit)
			)
		) > 7
	);

	/**
	 * « Plus grosses dépenses » KEEPS the parent's ranking, category and amount (OD-3) — a split
	 * transaction here is never re-ranked or relabelled from its parts, only flagged. The badge is
	 * always the INERT form, never `interactive`: the desktop card wrapping this table carries
	 * `overflow-hidden` on BOTH axes (a non-`visible` value on one CSS Overflow axis forces the other
	 * to `auto`, so it cannot be relaxed to `overflow-y-visible` — that computes straight back to
	 * `auto`), which would clip the interactive branch's hover bubble on every row. The detail is
	 * one click away regardless: every row in this table is already the transaction that produced it.
	 */
	function badgeParts(
		indicator: NonNullable<(typeof report.largestExpenses)[number]['splitIndicator']>
	): Array<{ category: string; amountCents: number }> {
		return indicator.parts.map((part) => ({
			category: categoryDisplayName(part.category),
			amountCents: part.amountCents
		}));
	}

	type NatureSegment = { label: string; color: string; cents: number; pct: number };

	function buildNatureSegments(na: typeof report.natureAnalysis): NatureSegment[] {
		const raw = [
			{ nature: 'spending' as const, cents: na.spendingCents },
			{ nature: 'investment' as const, cents: na.investmentCents },
			{ nature: 'transfer' as const, cents: na.transferCents },
			{ nature: 'fee' as const, cents: na.feeCents },
			{ nature: 'uncategorized' as const, cents: na.uncategorizedCents }
		];
		const total = raw.reduce((s, seg) => s + seg.cents, 0) || 1;
		return raw
			.filter((seg) => seg.cents > 0)
			.map((seg) => ({
				label: natureLabel(seg.nature),
				color: NATURE_COLORS[seg.nature] ?? CATEGORY_PALETTE_OTHERS,
				cents: seg.cents,
				pct: (seg.cents / total) * 100
			}));
	}

	/** The top categories, then the rest as one named row (#1408): an unlabelled grey arc left the
	 *  legend summing below 100 % with nothing saying where the remainder went. */
	function buildCategoryDonutSegments(
		categories: Array<{ category: string; amountCents: number; percentageOfExpenses: number }>,
		categoryCount: number
	): DonutSegment[] {
		const segments = categories.map((category) => ({
			label: categoryDisplayName(category.category),
			color: categoryColor(data.categoryColors, category.category),
			pct: category.percentageOfExpenses * 100,
			amount: formatCents(category.amountCents, getLocale(), baseUnit)
		}));
		const shownCents = categories.reduce((sum, category) => sum + category.amountCents, 0);
		const otherCount = categoryCount - categories.length;
		if (otherCount <= 0) return segments;
		return [
			...segments,
			{
				label:
					otherCount > 1
						? m.reports_cash_flow_other({ count: String(otherCount) })
						: m.reports_donut_other_one({ count: otherCount }),
				color: CATEGORY_PALETTE_OTHERS,
				pct: Math.max(0, 100 - segments.reduce((sum, segment) => sum + segment.pct, 0)),
				amount: formatCents(report.expenseCents - shownCents, getLocale(), baseUnit)
			}
		];
	}

	const natureSegments = $derived(buildNatureSegments(report.natureAnalysis));
	const categoryDonutSegments = $derived(
		buildCategoryDonutSegments(report.topCategories, report.expenseCategoryCount)
	);

	/**
	 * The top categories' whole-number shares, computed ONCE for the three places this page prints
	 * them: the donut legend, the desktop table and the mobile cards.
	 *
	 * Computed once rather than three times because a rule applied at more than one site was
	 * measured to drift in this repository, and three sites on one screen would drift visibly. The
	 * donut legend gets the same numbers by construction rather than by copying: DonutChart calls
	 * `apportionPercentages` over the same shares, so agreeing is not something either side has to
	 * remember to do.
	 */
	const categoryPercents = $derived(
		apportionPercentages(
			report.topCategories.map((category) => category.percentageOfExpenses * 100)
		)
	);

	/**
	 * The nature bar's shares. A full partition of the period's outflow, so these sum to 100. The
	 * 12 % threshold below still reads the EXACT share, not this one: it decides whether a segment
	 * is wide enough to hold text, which is a question about geometry rather than about the figure.
	 */
	const naturePercents = $derived(
		apportionPercentages(natureSegments.map((segment) => segment.pct))
	);
	const categoryDonutMeta = $derived(
		`${formatCents(report.expenseCents, getLocale(), baseUnit)} · ${
			report.expenseCategoryCount > 1
				? m.reports_donut_category_count_many({ count: report.expenseCategoryCount })
				: m.reports_donut_category_count_one({ count: report.expenseCategoryCount })
		}`
	);

	/**
	 * The donut's centre figure, through `formatCents` like every other money figure in the app.
	 *
	 * It was the one exception, hand-rolled as `${Math.round(cents / 100)} €`, and both halves of
	 * that expression were wrong on screen. The rounding printed « 215 € » in the centre while
	 * `categoryDonutMeta` — the same `report.expenseCents`, 8 px above — read « 214,50 € ». And with
	 * no `Intl` behind it there were no thousands separators, so a large total ran together as
	 * « 1005002785 € ». Both were measured in a real browser before this line changed.
	 */
	const categoryDonutCenterValue = $derived(
		formatCents(report.expenseCents, getLocale(), baseUnit)
	);

	function formatDelta(amountCents: number): string {
		const sign = amountCents > 0 ? '+' : '';
		return `${sign}${formatCents(amountCents, getLocale(), baseUnit)}`;
	}

	function takeawaySegments(takeaway: Takeaway): Array<{ text: string; bold: boolean }> {
		const text = resolveTakeawayText(takeaway);
		return text.split('**').map((segment, i) => ({ text: segment, bold: i % 2 === 1 }));
	}

	function confidenceLabel(confidence: 'faible' | 'moyenne' | 'haute'): string {
		if (confidence === 'haute') return m.reports_confidence_high();
		if (confidence === 'moyenne') return m.reports_confidence_medium();
		return m.reports_confidence_low();
	}

	function forecastConfidenceLabel(tier: FlowConfidenceTier): string {
		if (tier === 'high') return m.reports_confidence_high();
		if (tier === 'medium') return m.reports_confidence_medium();
		return m.reports_confidence_low();
	}

	function forecastCadenceLabel(cadence: FlowCadence): string {
		if (cadence === 'weekly') return m.reports_forecast_cadence_weekly();
		if (cadence === 'biweekly') return m.reports_forecast_cadence_biweekly();
		if (cadence === 'monthly') return m.reports_forecast_cadence_monthly();
		if (cadence === 'quarterly') return m.reports_forecast_cadence_quarterly();
		return m.reports_forecast_cadence_yearly();
	}

	// Confidence tone mapping is a fixed design decision — never 'danger': a low-confidence
	// recurrence isn't an error, just a softer signal (elevated = success, medium = warning, low =
	// neutral).
	function forecastConfidenceTone(tier: FlowConfidenceTier): 'success' | 'warning' | 'neutral' {
		if (tier === 'high') return 'success';
		if (tier === 'medium') return 'warning';
		return 'neutral';
	}

	// averageAmountCents is always a positive magnitude (RecurringFlow never stores a signed
	// amount) — the sign here is derived purely from direction, mirroring formatDelta()'s
	// sign-prefix convention above so income/expense isn't color-only.
	function formatFlowAmount(direction: 'income' | 'expense', amountCents: number): string {
		const sign = direction === 'income' ? '+' : '-';
		return `${sign}${formatCents(amountCents, getLocale(), baseUnit)}`;
	}
</script>

{#snippet topName(category: TopCategory)}
	<div class="font-medium wrap-anywhere text-zinc-900">
		{categoryDisplayName(category.category)}
	</div>
	<div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
		<div
			class="h-full rounded-full {widthClass(category.percentageOfExpenses * 100)} {hexToBgClass(
				categoryColor(data.categoryColors, category.category)
			)}"
		></div>
	</div>
{/snippet}
{#snippet topCount(category: TopCategory)}
	<span class="text-zinc-500 tabular-nums">{category.transactionCount}</span>
{/snippet}
{#snippet topShare(category: TopCategory)}
	<span class="font-medium text-zinc-900 tabular-nums">{formatPercent(category.percent)}</span>
{/snippet}

{#snippet expenseLabel(expense: LargestExpense)}
	<span class="font-medium wrap-anywhere text-zinc-900">{expense.label}</span>
{/snippet}
{#snippet expenseCategory(expense: LargestExpense)}
	<!-- min-h-[22px] RESERVES the inert badge's own height on this line for every row, split or not,
	     never `h-`, which would clamp instead: a fixed height absorbs an overflow invisibly where a
	     minimum lets it grow and stay visible. -->
	<div class="flex min-h-[22px] min-w-0 items-center gap-1.5 text-zinc-500">
		<span class="min-w-0 truncate">{categoryDisplayName(expense.category)}</span>
		{#if expense.splitIndicator}
			<SplitBadge
				parts={badgeParts(expense.splitIndicator)}
				otherCategoryCount={expense.splitIndicator.otherCategoryCount}
				dominantCategory={categoryDisplayName(expense.splitIndicator.dominantCategory)}
			/>
		{/if}
	</div>
{/snippet}
{#snippet expenseAmount(expense: LargestExpense)}
	<span class="font-semibold text-negative tabular-nums">
		{formatCents(expense.amountCents, getLocale(), baseUnit)}
	</span>
{/snippet}

{#snippet recurringLabel(rec: Recurring)}
	<span class="font-medium wrap-anywhere text-zinc-700">{rec.label}</span>
{/snippet}
{#snippet recurringCategory(rec: Recurring)}
	<span class="text-zinc-500">{categoryDisplayName(rec.category)}</span>
{/snippet}
{#snippet recurringCount(rec: Recurring)}
	<span class="text-zinc-500 tabular-nums">{rec.count}</span>
{/snippet}
{#snippet recurringLast(rec: Recurring)}
	<span class="text-zinc-500 tabular-nums">{rec.lastDate}</span>
{/snippet}
{#snippet recurringConfidence(rec: Recurring)}
	<span class="text-zinc-500">{confidenceLabel(rec.confidence)}</span>
{/snippet}
{#snippet recurringAverage(rec: Recurring)}
	<span class="font-medium text-zinc-700 tabular-nums">
		{formatCents(rec.amountCents, getLocale(), baseUnit)}
	</span>
{/snippet}
{#snippet recurringTotal(rec: Recurring)}
	<span class="font-medium text-zinc-700 tabular-nums">
		{formatCents(rec.totalAmountCents, getLocale(), baseUnit)}
	</span>
{/snippet}

{#snippet flowLabel(flow: Flow)}
	<span class="font-medium wrap-anywhere text-zinc-700">{flow.label}</span>
{/snippet}
{#snippet flowCategory(flow: Flow)}
	<span class="text-zinc-500">{categoryDisplayName(flow.category)}</span>
{/snippet}
{#snippet flowCadence(flow: Flow)}
	<span class="text-zinc-500">{forecastCadenceLabel(flow.cadence)}</span>
{/snippet}
{#snippet flowConfidence(flow: Flow)}
	<Badge tone={forecastConfidenceTone(flow.confidence)}>
		{forecastConfidenceLabel(flow.confidence)}
	</Badge>
{/snippet}
{#snippet flowAmount(flow: Flow)}
	<span
		class="font-medium tabular-nums {flow.direction === 'income'
			? 'text-positive'
			: 'text-negative'}"
	>
		{formatFlowAmount(flow.direction, flow.averageAmountCents)}
	</span>
{/snippet}

<svelte:head>
	<title>{m.reports_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<div class="mx-auto max-w-6xl space-y-6">
		<!-- 1 · TITRE + FILTRE PÉRIODE -->
		<div class="flex flex-wrap items-end justify-between gap-4">
			<div>
				<h1 class={pageTitle}>{m.reports_heading()}</h1>
			</div>
			<!-- #547. The same Periode panel /transactions mounts, with this screen's preset set
			     passed as a prop. It replaces a Select plus two text date boxes plus a submit: the
			     boxes worked, but no calendar was reachable anywhere on this route, and the option
			     list was written out here and again in the mobile chrome below.

			     No `method="GET"` form any more. The panel applies through `goto`, and
			     `periodQueryOfRange` decides whether the URL carries a named period or a custom
			     pair, so a preset keeps its name and its comparisonMonth. -->
			{#if view === 'period'}
				<div class="hidden items-end gap-2 lg:flex" data-period-panel>
					<PeriodFilter
						dimensionLabel={m.reports_period_label()}
						from={period.fromDate}
						to={period.toDate}
						invalid={false}
						locale={getLocale()}
						todayIso={data.todayIso}
						presets={REPORTING_PERIOD_PRESET_IDS}
						triggerSize="field"
						allowCustomRung={true}
						clearAriaLabel={m.reports_period_reset_aria()}
						onApply={applyPeriod}
						onClear={resetPeriod}
					/>
				</div>
			{/if}
		</div>

		<!-- Three views of one report (owner 2026-11-27): the period's figures, the months side by
		     side, the forecast. Links, not buttons: the view is in the URL, so back, reload and a
		     shared link keep it, and it works before the page's script runs. -->
		<nav aria-label={m.reports_views_label()} class="border-b border-zinc-200">
			<ul class="-mb-px flex flex-wrap gap-x-6">
				{#each views as option (option.id)}
					<li>
						<a
							href={viewHref(option.id)}
							aria-current={view === option.id ? 'page' : undefined}
							class="inline-flex min-h-11 items-center border-b-2 text-sm font-medium transition-colors {view ===
							option.id
								? 'border-zinc-900 text-zinc-900'
								: 'border-transparent text-zinc-500 hover:text-zinc-900'}"
						>
							{option.label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>

		{#if view === 'period'}
			<!-- 1 · SÉLECTEUR DE PÉRIODE (mobile) -->
			<!-- Same component, `surface="mobile"` and `allowCustomRung={false}`: the custom rung relies
		     on a Tooltip and touch has no hover to open one, so the mobile ladder stops one rung
		     earlier. Same choice /transactions made for the same reason. -->
			<!-- #1295: no label above the trigger, which already reads « Period : <value> »; no card
			     around one control either (owner 2026-12-05). -->
			<div class="lg:hidden">
				<div data-period-panel>
					<PeriodFilter
						dimensionLabel={m.reports_period_label()}
						from={period.fromDate}
						to={period.toDate}
						invalid={false}
						locale={getLocale()}
						todayIso={data.todayIso}
						presets={REPORTING_PERIOD_PRESET_IDS}
						allowCustomRung={false}
						surface="mobile"
						backLabel={m.common_close()}
						clearAriaLabel={m.reports_period_reset_aria()}
						onApply={applyPeriod}
						onClear={resetPeriod}
					/>
				</div>
			</div>

			<div class="space-y-3">
				<HeroFigures {...headline} />
				<p data-report-count class="px-1 text-sm text-zinc-500 tabular-nums">
					{report.transactionCount === 1
						? m.transactions_total_one({ count: report.transactionCount })
						: m.transactions_total_many({ count: report.transactionCount })} · {m.reports_expense_per_day(
						{ amount: formatCents(report.expenseAveragePerDayCents, getLocale(), baseUnit) }
					)}
				</p>
			</div>

			<!-- Once, under the strip, and only when it explains a figure on this screen (#212). -->
			{#if report.transfersLeftOutCount > 0}
				<p class="-mt-2 text-xs text-zinc-500">{m.totals_linked_transfers_left_out()}</p>
			{/if}
			<LeftOutNotice leftOut={data.leftOut} converted={data.converted} class="-mt-2" />

			{#if !hasData}
				{#snippet emptyIcon()}
					<Icon name="reports" class="h-5 w-5 text-zinc-400" />
				{/snippet}
				{#snippet emptyAction()}
					<div class="mt-1 flex w-full flex-col items-center gap-2 sm:w-auto sm:flex-row">
						<Button href="/imports" class="w-full sm:w-auto">
							{m.reports_empty_import_cta()}
						</Button>
						<!-- Used to be `form="period-form-mobile"` with `type="submit"`, which resubmitted
					     the period form. That form is gone with #547, so this opens the period panel
					     instead: BOTH panels are in the DOM at every width and only one is visible, so
					     the visible one is the one to open. Checking `offsetParent` rather than the
					     viewport width keeps this correct if the breakpoint ever moves. -->
						<Button class="w-full sm:w-auto" variant="secondary" onclick={openPeriodPanel}>
							{m.reports_empty_change_period_cta()}
						</Button>
					</div>
				{/snippet}
				<EmptyState
					icon={emptyIcon}
					title={m.reports_empty_heading()}
					description={m.reports_empty_description()}
					action={emptyAction}
				/>
			{:else}
				<!-- 2 · À RETENIR -->
				{#if report.takeaways.length > 0}
					<div class="{cardBase} p-5">
						<h2 class="{sectionTitle} text-zinc-900">
							{m.reports_takeaways_heading()}
						</h2>
						<ul class="mt-3 space-y-2.5">
							{#each report.takeaways as takeaway (takeaway.code)}
								<li class="flex items-start gap-2.5 text-sm text-zinc-700">
									<span
										class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full {takeawayDot(takeaway.code)}"
									></span>
									<span>
										{#each takeawaySegments(takeaway) as segment, i (i)}{#if segment.bold}<strong
													class="font-semibold text-zinc-900"
												>
													{segment.text}
												</strong>{:else}{segment.text}{/if}{/each}
									</span>
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				<!-- #190: the selected period's flow, from the same allocations as the figures above. -->
				<section aria-labelledby="cash-flow-heading" class="{cardBase} p-5">
					<h2 id="cash-flow-heading" class="{sectionTitle} text-zinc-900">
						{m.reports_cash_flow_heading()}
					</h2>
					<div class="mt-3">
						<CashFlowSankey flow={data.cashFlow} colors={data.categoryColors} />
					</div>
				</section>

				<!-- 3 · ANALYSE VISUELLE -->
				<div>
					<div class="grid grid-cols-1 gap-4 {natureSegments.length > 1 ? 'lg:grid-cols-2' : ''}">
						<!-- Donut : Sorties par catégorie -->
						<div class="{cardBase} p-5">
							<DonutChart
								segments={categoryDonutSegments}
								period="{data.period.fromDate}/{data.period.toDate}"
								othersColor={CATEGORY_PALETTE_OTHERS}
								title={m.reports_donut_title()}
								meta={categoryDonutMeta}
								centerCaption={m.reports_donut_total_label()}
								centerValue={categoryDonutCenterValue}
								emptyText={m.reports_empty_no_expense()}
							/>
						</div>

						<!-- #1295: drawn only with two parts or more; one bar at 100 % repeats the expense figure. -->
						{#if natureSegments.length > 1}
							<div class="{cardBase} p-5">
								<div class="flex items-baseline justify-between">
									<h3 class="{sectionTitle} text-zinc-900">
										{m.reports_nature_title()}
									</h3>
								</div>
								<div class="mt-4 flex h-8 w-full overflow-hidden rounded-md ring-1 ring-zinc-200">
									{#each natureSegments as segment, i (segment.label)}
										<Tooltip
											label={labelledValue(
												segment.label,
												formatCents(segment.cents, getLocale(), baseUnit)
											)}
											wrapperClass="contents"
										>
											<!-- Purely informative segment (no click action) made focusable so its
											 Tooltip is reachable via keyboard, per the "never hover-only" rule.
											 No interactive role is added on purpose (nothing happens on activation). -->
											<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
											<!-- `#fff`, not `text-white`: the segment's hue is fixed in both themes (#1462), so its label is too. -->
											<div
												aria-label={labelledValue(
													segment.label,
													formatCents(segment.cents, getLocale(), baseUnit)
												)}
												tabindex="0"
												class="relative flex items-center justify-center text-[11px] font-semibold text-[#fff] {widthClass(
													segment.pct
												)} {hexToBgClass(segment.color)}"
											>
												{#if segment.pct >= 12}{formatPercent(naturePercents[i])}{/if}
											</div>
										</Tooltip>
									{/each}
								</div>
								<ul class="mt-4 space-y-2 text-[13px]">
									{#each natureSegments as segment (segment.label)}
										<li class="flex items-center gap-2">
											<span class="h-2.5 w-2.5 shrink-0 rounded-sm {hexToBgClass(segment.color)}"
											></span>
											<span class="flex-1 text-zinc-700">{segment.label}</span>
											<span class="font-medium text-zinc-900 tabular-nums">
												{formatCents(segment.cents, getLocale(), baseUnit)}
											</span>
										</li>
									{/each}
								</ul>
							</div>
						{/if}
					</div>
				</div>

				<!-- 4 · Top catégories + Plus grosses dépenses -->
				<div>
					<div class="grid grid-cols-1 gap-4 {longExpenses ? 'xl:grid-cols-2' : 'lg:grid-cols-2'}">
						<!-- desktop -->
						<div class="hidden overflow-hidden rounded-lg border border-zinc-200 bg-white lg:block">
							<div class="border-b border-zinc-100 px-4 py-3">
								<h3 class="{sectionTitle} text-zinc-900">
									{m.reports_top_categories_title()}
								</h3>
							</div>
							{#if report.topCategories.length > 0}
								<div class="overflow-x-auto">
									<DataTable
										columns={categoryColumns}
										rows={topCategories}
										sort={topSort.sort}
										sortable={['amount']}
										sortHref={topSort.href}
									/>
								</div>
							{:else}
								<p class="px-5 py-4 text-sm text-zinc-500">{m.reports_empty_no_expense()}</p>
							{/if}
						</div>

						<!-- mobile -->
						<div class="lg:hidden">
							<h3 class="px-1 {sectionTitle} text-zinc-900">
								{m.reports_top_categories_title()}
							</h3>
							{#if report.topCategories.length > 0}
								<div class="mt-3 space-y-2.5">
									{#each topCategories as category (category.id)}
										<div class="{cardBase} p-4">
											<div class="flex items-baseline justify-between gap-3">
												<span class="truncate text-sm font-semibold text-zinc-900">
													{categoryDisplayName(category.category)}
												</span>
												<div class="flex shrink-0 items-baseline gap-3">
													<span class="text-xs text-zinc-500 tabular-nums">
														{category.transactionCount === 1
															? m.reports_top_categories_count_one({
																	count: category.transactionCount
																})
															: m.reports_top_categories_count_many({
																	count: category.transactionCount
																})}
													</span>
													<span class="text-sm font-semibold text-zinc-900 tabular-nums">
														{formatPercent(category.percent)}
													</span>
												</div>
											</div>
											<div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
												<div
													class="h-full rounded-full {widthClass(
														category.percentageOfExpenses * 100
													)} {hexToBgClass(categoryColor(data.categoryColors, category.category))}"
												></div>
											</div>
										</div>
									{/each}
								</div>
							{:else}
								<p class="mt-3 {cardBase} px-5 py-4 text-sm text-zinc-500">
									{m.reports_empty_no_expense()}
								</p>
							{/if}
						</div>

						<!-- desktop -->
						<div class="hidden overflow-hidden rounded-lg border border-zinc-200 bg-white lg:block">
							<div class="border-b border-zinc-100 px-4 py-3">
								<h3 class="{sectionTitle} text-zinc-900">
									{m.reports_largest_expenses_title()}
								</h3>
							</div>
							{#if report.largestExpenses.length > 0}
								<div class="overflow-x-auto">
									<DataTable
										columns={expenseColumns}
										rows={largestExpenses}
										sort={largestSort.sort}
										sortable={['amount']}
										sortHref={largestSort.href}
									/>
								</div>
							{:else}
								<p class="px-5 py-4 text-sm text-zinc-500">{m.reports_empty_no_expense_detail()}</p>
							{/if}
						</div>

						<!-- mobile -->
						<div class="lg:hidden">
							<h3 class="px-1 {sectionTitle} text-zinc-900">
								{m.reports_largest_expenses_title()}
							</h3>
							{#if report.largestExpenses.length > 0}
								<div class="mt-3 space-y-2.5">
									{#each largestExpenses as expense (expense.id)}
										<div class="flex items-center justify-between gap-3 {cardBase} p-4">
											<div class="min-w-0">
												<div class="truncate text-sm font-semibold text-zinc-900">
													{expense.label}
												</div>
												<!-- min-h-[22px] reserves the badge's own height on this line — see the
											     desktop table cell above for why it is a minimum, never a fixed height. -->
												<div class="mt-0.5 flex min-h-[22px] min-w-0 items-center gap-1.5">
													<span class="min-w-0 truncate text-xs text-zinc-500">
														{categoryDisplayName(expense.category)}
													</span>
													{#if expense.splitIndicator}
														<SplitBadge
															parts={badgeParts(expense.splitIndicator)}
															otherCategoryCount={expense.splitIndicator.otherCategoryCount}
															dominantCategory={categoryDisplayName(
																expense.splitIndicator.dominantCategory
															)}
														/>
													{/if}
												</div>
											</div>
											<div class="shrink-0 text-sm font-semibold text-negative tabular-nums">
												{formatCents(expense.amountCents, getLocale(), baseUnit)}
											</div>
										</div>
									{/each}
								</div>
							{:else}
								<p class="mt-3 {cardBase} px-5 py-4 text-sm text-zinc-500">
									{m.reports_empty_no_expense_detail()}
								</p>
							{/if}
						</div>
					</div>
				</div>

				<!-- 6 · ANNEXES -->
				{#if report.recurringPayments.length > 0}
					<div id="annexe-recurrences" class="scroll-mt-6">
						<div class="flex items-center gap-2">
							<h2 class="{sectionTitle} text-zinc-900">
								{m.reports_appendix_heading()}
							</h2>
							<div class="h-px flex-1 bg-zinc-200"></div>
						</div>
						<!-- desktop -->
						<div
							class="mt-3 hidden overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50/50 lg:block"
						>
							<div class="border-b border-zinc-100 px-4 py-3">
								<h3 class="text-sm font-medium text-zinc-600">{m.reports_recurring_title()}</h3>
								<p class="mt-1 text-xs text-zinc-500">{m.reports_recurring_subtitle()}</p>
							</div>
							<div class="overflow-x-auto">
								<DataTable
									columns={recurringColumns}
									rows={recurringPayments}
									sort={recurringSort.sort}
									sortable={['average', 'total']}
									sortHref={recurringSort.href}
								/>
							</div>
						</div>

						<!-- mobile -->
						<div class="mt-3 lg:hidden">
							<h3 class="px-1 {sectionTitle} text-zinc-900">
								{m.reports_recurring_title()}
							</h3>
							<p class="mt-1 px-1 text-xs text-zinc-500">{m.reports_recurring_subtitle()}</p>
							<div class="mt-3 space-y-2.5">
								{#each recurringPayments as rec (rec.id)}
									<div class="{cardBase} p-4">
										<div class="flex items-start justify-between gap-3">
											<div class="min-w-0">
												<div class="truncate font-medium text-zinc-900">{rec.label}</div>
												<div class="mt-0.5 truncate text-xs text-zinc-500">
													{categoryDisplayName(rec.category)}
												</div>
											</div>
											<span class="shrink-0">
												<Badge tone="neutral">
													{m.reports_recurring_confidence_badge({
														level: confidenceLabel(rec.confidence)
													})}
												</Badge>
											</span>
										</div>
										<div class="mt-3 flex items-end justify-between gap-3">
											<div class="text-xs text-zinc-500">
												{rec.count === 1
													? m.reports_recurring_meta_one({ count: rec.count, date: rec.lastDate })
													: m.reports_recurring_meta_many({ count: rec.count, date: rec.lastDate })}
											</div>
											<div class="shrink-0 text-right">
												<div class="font-semibold text-zinc-900 tabular-nums">
													{formatCents(rec.amountCents, getLocale(), baseUnit)}
												</div>
												<div class="text-xs text-zinc-500 tabular-nums">
													{m.reports_recurring_table_total()}: {formatCents(
														rec.totalAmountCents,
														getLocale(),
														baseUnit
													)}
												</div>
											</div>
										</div>
									</div>
								{/each}
							</div>
						</div>
					</div>
				{/if}
			{/if}
		{:else if view === 'forecast'}
			<!-- 5 · PRÉVISION DE TRÉSORERIE: the tab names it, so no visible label repeats it. -->
			<section aria-label={m.reports_forecast_heading()}>
				<LeftOutNotice leftOut={data.leftOut} converted={data.converted} />
				{#if cashFlowForecast.emptyState === null}
					<!-- On a phone the curve sits on the page, with no card to take width from it. -->
					<div class="mt-3 lg:rounded-lg lg:border lg:border-zinc-200 lg:bg-white lg:p-5">
						<div class="flex flex-wrap items-center justify-between gap-x-3 lg:-my-2">
							<h3 class="text-sm font-medium text-zinc-600">{m.reports_forecast_chart_title()}</h3>
							<!-- The last word ends on the curve's edge, its target past it. -->
							<div class="-mx-2">
								<ChartPeriods
									label={m.reports_forecast_months_aria()}
									options={FORECAST_DAYS.map((days) => ({
										value: String(days),
										label:
											days === 30
												? m.reports_forecast_months_one()
												: m.reports_forecast_months_many({ count: days / 30 })
									}))}
									value={String(data.forecastDays)}
									onchoose={chooseForecastDays}
								/>
							</div>
						</div>
						<div class="mt-3">
							<CashFlowForecastChart
								days={cashFlowForecast.days}
								todayIndex={cashFlowForecast.todayIndex}
								hasBalanceAnchor={cashFlowForecast.hasBalanceAnchor}
							/>
						</div>
					</div>

					<!-- desktop -->
					<div
						class="mt-3 hidden overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50/50 lg:block"
					>
						<div class="border-b border-zinc-100 px-4 py-3">
							<div class="flex items-center">
								<h3 class="text-sm font-medium text-zinc-600">
									{m.reports_forecast_flows_title()}
								</h3>
								<InfoTip text={m.reports_forecast_flows_intro()} />
							</div>
						</div>
						<div class="overflow-x-auto">
							<div id="forecast-flows">
								<DataTable
									columns={flowColumns}
									rows={shownForecastFlows}
									sort={flowSort.sort}
									sortable={['amount']}
									sortHref={flowSort.href}
								/>
							</div>
						</div>
						{#if includedForecastFlows.length > SUMMARY_ROWS}
							<SeeAll
								foot
								count={includedForecastFlows.length}
								bind:all={allFlows}
								controls="forecast-flows"
							/>
						{/if}
					</div>

					<!-- mobile -->
					<div class="mt-3 lg:hidden">
						<div class="flex items-center">
							<h3 class="px-1 {sectionTitle} text-zinc-900">
								{m.reports_forecast_flows_title()}
							</h3>
							<InfoTip text={m.reports_forecast_flows_intro()} />
						</div>
						<div id="forecast-flows-cards" class="mt-1 space-y-2.5">
							{#each shownForecastFlows as flow (flow.id)}
								<div class="{cardBase} p-4">
									<div class="flex items-start justify-between gap-3">
										<div class="min-w-0">
											<div class="truncate font-medium text-zinc-900">{flow.label}</div>
											<div class="mt-0.5 truncate text-xs text-zinc-500">
												{categoryDisplayName(flow.category)}
											</div>
										</div>
										<span class="shrink-0">
											<Badge tone={forecastConfidenceTone(flow.confidence)}>
												{forecastConfidenceLabel(flow.confidence)}
											</Badge>
										</span>
									</div>
									<div class="mt-3 flex items-end justify-between gap-3">
										<div class="text-xs text-zinc-500">
											{forecastCadenceLabel(flow.cadence)}
										</div>
										<div
											class="shrink-0 font-semibold tabular-nums {flow.direction === 'income'
												? 'text-positive'
												: 'text-negative'}"
										>
											{formatFlowAmount(flow.direction, flow.averageAmountCents)}
										</div>
									</div>
								</div>
							{/each}
						</div>
						{#if includedForecastFlows.length > SUMMARY_ROWS}
							<SeeAll
								class="mt-1"
								count={includedForecastFlows.length}
								bind:all={allFlows}
								controls="forecast-flows-cards"
							/>
						{/if}
					</div>
				{:else}
					<!-- NO ACTION on either empty state, and that is the fix rather than an omission (#202).
					     Both used to offer `#annexe-recurrences`, which renders behind
					     `{#if report.recurringPayments.length > 0}` further down this page. That list is the
					     SELECTED PERIOD's expenses with a >= 2-occurrence gate, unrelated to the 12-month
					     detector `cashFlowForecast` runs on, and in `all-stale` the two are close to
					     anti-correlated — a stale stream is silent longer than one tolerated cycle, so it
					     has 0 or 1 occurrence in the period and cannot reach that gate. The one action an
					     empty state offered did nothing.
					     Giving the anchor a stable target was refused: the link would resolve and land on an
					     empty section, moving a dead end rather than removing one. The copy carries it
					     instead — `empty` states the condition to reach, `stale` says the projection comes
					     back on its own. -->
					{#if cashFlowForecast.emptyState === 'all-stale'}
						<EmptyState
							class="mt-3"
							title={m.reports_forecast_stale_title()}
							description={m.reports_forecast_stale_description()}
						/>
					{:else}
						<EmptyState
							class="mt-3"
							title={m.reports_forecast_empty_title()}
							description={m.reports_forecast_empty_description()}
						/>
					{/if}
				{/if}
			</section>
		{:else}
			<!-- #418: its own thirteen months, shown whatever the selected period holds. -->
			<section aria-labelledby="month-flow-heading" class="{cardBase} p-5">
				<h2 id="month-flow-heading" class="{sectionTitle} text-zinc-900">
					{m.reports_month_flow_heading()}
				</h2>
				<div class="mt-3">
					<IncomeExpenseByMonthChart months={data.incomeExpenseByMonth} />
				</div>
				<LeftOutNotice leftOut={data.leftOut} converted={data.converted} class="mt-3" />
			</section>
		{/if}
	</div>
</main>
