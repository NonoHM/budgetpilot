<script lang="ts">
	import { fitFontSize } from '$lib/domain/textFit';
	import { formatBalanceRange, formatCents } from '$lib/money/display';
	import { getTransactionKind } from '$lib/domain/transaction';
	import type { TransactionNature } from '$lib/domain/transaction';
	import { afterNavigate, goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { isOpening } from '$lib/navigation/isOpening';
	import { enhance } from '$lib/forms/enhance';
	import Modal from '$lib/components/Modal.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import FormKey from '$lib/components/FormKey.svelte';
	import Button from '$lib/components/Button.svelte';
	import type { BlockDescriptions } from '$lib/components/blocks/BlockCatalogue.svelte';
	import BlockGrid, {
		BESIDE_ONLY_HIDDEN,
		measureBlocks
	} from '$lib/components/blocks/BlockGrid.svelte';
	import BlockEditor from '$lib/components/blocks/BlockEditor.svelte';
	import TodoList from '$lib/components/TodoList.svelte';
	import Avatar from '$lib/components/Avatar.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import Tooltip from '$lib/components/ui/Tooltip.svelte';
	import SplitBadge from '$lib/components/splits/SplitBadge.svelte';
	import PeriodFilter from '$lib/components/ui/PeriodFilter.svelte';
	import LeftOutNotice from '$lib/components/ui/LeftOutNotice.svelte';
	import { REPORTING_PERIOD_PRESET_IDS, periodQueryOfRange } from '$lib/domain/periodPresets';
	import { rowsThatFit } from '$lib/domain/blockLayout';
	import {
		dashboardBlocks,
		type DashboardBlock,
		type DashboardLayout
	} from '$lib/domain/dashboardLayout';
	import { withLateBills } from '$lib/domain/todo';
	import { getInitials } from '$lib/domain/initials';
	import { cardBase, inputBase, sectionTitle } from '$lib/styles';
	import Combobox from '$lib/components/ui/Combobox.svelte';
	import BudgetStatusCard from '$lib/components/ui/BudgetStatusCard.svelte';
	import GoalStatusCard from '$lib/components/ui/GoalStatusCard.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import { flowDirectionOptions } from '$lib/i18n/flowDirectionOptions';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import NoteField from '$lib/components/ui/NoteField.svelte';
	import HeroFigures from '$lib/components/ui/HeroFigures.svelte';
	import DashboardSkeleton from '$lib/components/DashboardSkeleton.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import { MIN_RANGE_MONTHS, timesInTen } from '$lib/domain/forecastRange';
	import CashFlowForecastChart from '$lib/components/ui/CashFlowForecastChart.svelte';
	import UpcomingBillsCard from '$lib/components/UpcomingBillsCard.svelte';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { getNatureTag } from '$lib/domain/natureLabels';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { asksToAddTransaction } from '$lib/domain/addTransactionLink';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import type { ActionData, PageData } from './$types';
	import Icon from '$lib/components/ui/Icon.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const summary = $derived(data.summary);
	// #1451: every figure on this page is a total, or a row of the period's read, which keeps only
	// rows in the member's base (see `readDashboardDataForRange`), so all of them are in the base.
	const baseUnit = $derived(baseDenomination());
	const recentTransactions = $derived(data.recentTransactions);
	// Savings goals are declarative/linked-account data, independent of transactions or budgets
	// (see CLAUDE.md's "Savings goals" note) — a user who only set up goals and net-worth
	// accounts, with no transaction imported yet, must still see their goals widget instead of
	// the generic "import your first statement" empty state.
	const hasDashboardData = $derived(
		data.transactionCount > 0 || data.budgets.length > 0 || data.savingsGoals.length > 0
	);
	// `hasDashboardData` keys on the CURRENT PERIOD's transactions, so a user with detected
	// recurring streams but no activity this period would otherwise land in the onboarding empty
	// state below and never see the upcoming-bills widget — precisely when it matters most
	// (Task 3, B5a). `hasStreams` is period-independent (computed over the detector's own 12-month
	// window, see service.ts), so it widens the "state with data" branch on its own. The header's
	// Import / Saisie manuelle buttons are gated on this same flag rather than on
	// `hasDashboardData`: they are the only import entry point left once the onboarding EmptyState
	// stops rendering, so keying them on the narrower flag stranded that state with no CTA at all.
	//
	// `hasStreams` narrowed to LIVE streams only since task 2026-08-02 (follow-up to #97, so
	// `UpcomingBillsCard` can tell "no flow ever detected" from "en veille" apart) — so a user whose
	// only detected stream has gone stale would otherwise lose this widening and see the onboarding
	// screen despite having real historical data on file. `emptyState === 'all-stale'` restores the
	// original "any stream ever detected, live or stale" reach on its own.
	const showDashboardBody = $derived(
		hasDashboardData ||
			data.upcomingBills.hasStreams ||
			data.upcomingBills.emptyState === 'all-stale'
	);
	// Every flag above is period-scoped or lookback-scoped, so none of them can tell "this account
	// has never had data" from "this account has data, just not in the period you are looking at".
	// Rendering the first-run copy over the second case is what made a user who had just imported 56
	// transactions conclude the import had failed (blind session, finding A7). `accountSpan` is the
	// only account-level fact on this payload, and it narrows the onboarding branch rather than
	// replacing it: on a genuinely empty account `count` is 0 and the copy below is untouched. It is
	// read only when the period is empty: a period with transactions already answers.
	const hasAccountHistory = $derived(
		data.transactionCount > 0 || (data.accountSpan?.count ?? 0) > 0
	);
	// #1481: the tiles add only the period's rows in the base (converted ones included), so with
	// none and some left out, their zeros say nothing about the period.
	const leadWithLeftOut = $derived(
		showDashboardBody && data.transactionCount === 0 && data.leftOut.count > 0
	);
	// `formatShortDate` decides the year PER DATE against the current year, which is what keeps this
	// unambiguous across a year boundary at no extra cost: two dates that both omit the year are
	// both in the current year and therefore cannot span one. Measured across six boundary cases,
	// including "du 3 déc. 2025 au 12 janv." and "du 1 mars 2024 au 27 avr." — asymmetric, and the
	// asymmetry is exactly what carries the information. Kept rather than forcing the year on both
	// sides, which would only add noise to the common single-year case.
	const accountSpanDescription = $derived.by(() => {
		if (!data.accountSpan) return '';
		const { count, firstDate, lastDate } = data.accountSpan;
		if (!firstDate || !lastDate) return '';
		const locale = getLocale();
		const args = {
			count,
			from: formatShortDate(firstDate, locale),
			to: formatShortDate(lastDate, locale)
		};
		return count !== 1
			? m.dashboard_other_period_description_many(args)
			: m.dashboard_other_period_description_one(args);
	});
	// Delta = projected balance at the end of the horizon minus today's known balance (the ledger's
	// realized/projected boundary, see CashFlowLedger.todayIndex) — colored per the app's standard
	// monetary convention (emerald positive / rose negative), unlike the chart's own monochrome
	// trace (see CLAUDE.md's forecast palette decision).
	const forecastToday = $derived(data.cashFlowForecast.days[data.cashFlowForecast.todayIndex]);
	const forecastEnd = $derived(data.cashFlowForecast.days[data.cashFlowForecast.days.length - 1]);
	const forecastDeltaCents = $derived(
		(forecastEnd?.balanceCents ?? 0) - (forecastToday?.balanceCents ?? 0)
	);
	const forecastEndFormatted = $derived(
		formatCents(forecastEnd?.balanceCents ?? 0, getLocale(), baseUnit)
	);
	const forecastRange = $derived(data.cashFlowForecast.monthEndRange ?? null);
	const forecastHeadline = $derived(
		forecastRange?.state === 'range'
			? m.bills_amount_range(
					formatBalanceRange(
						forecastRange.lowCents.at(-1) ?? 0,
						forecastRange.highCents.at(-1) ?? 0,
						getLocale(),
						baseUnit
					)
				)
			: forecastEndFormatted
	);
	// Red once the whole figure is below zero: a range that only starts there says it with its sign.
	const forecastIsNegative = $derived(
		(forecastRange?.state === 'range'
			? (forecastRange.highCents.at(-1) ?? 0)
			: (forecastEnd?.balanceCents ?? 0)) < 0
	);
	const forecastRangeNote = $derived.by(() => {
		if (!forecastRange) return null;
		if (forecastRange.state === 'range') {
			return m.dashboard_forecast_range_info({
				months: forecastRange.months,
				times: timesInTen(forecastRange.months)
			});
		}
		if (forecastRange.state === 'too-few-months') {
			return m.dashboard_forecast_range_too_few({ months: MIN_RANGE_MONTHS });
		}
		if (forecastRange.state === 'too-many-movements') return m.dashboard_forecast_range_too_many();
		const date = formatShortDate(forecastRange.since, getLocale());
		return forecastRange.state === 'balance-behind'
			? m.dashboard_forecast_range_balance_behind({ date })
			: m.dashboard_forecast_range_movements_behind({ date });
	});
	const forecastDeltaFormatted = $derived(
		`${forecastDeltaCents >= 0 ? '+' : ''}${formatCents(forecastDeltaCents, getLocale(), baseUnit)}`
	);
	const forecastEndDateFormatted = $derived(
		forecastEnd ? formatShortDate(forecastEnd.date, getLocale()) : ''
	);
	const period = $derived(data.period);
	// Perceptible-delay site: the dashboard's own `load()` re-runs on every period-selector
	// change (client-side `goto('?period=...')`), same technique as /transactions' Skeleton.
	const isNavigatingDashboard = $derived(isOpening('/'));
	const natureAnalysis = $derived(data.natureAnalysis);
	const budgetSummaries = $derived(data.summary.categorySummaries.slice(0, 6));

	/**
	 * Recent transactions keep the parent's own category (never re-ranked or relabelled from a
	 * répartition's parts, same OD-3 posture as `/reports`' largest expenses) and only gain the
	 * badge. Interactive: this card carries no `overflow-hidden` ancestor (`cardBase` has none), so
	 * the hover bubble is never clipped — unlike `/reports`' desktop table.
	 */
	function badgeParts(
		indicator: NonNullable<(typeof recentTransactions)[number]['splitIndicator']>
	): Array<{ category: string; amountCents: number }> {
		return indicator.parts.map((part) => ({
			category: categoryDisplayName(part.category),
			amountCents: part.amountCents
		}));
	}

	// Saved from this page since it was loaded: no figure depends on it, so nothing is read again.
	let savedLayout = $state.raw<DashboardLayout>();
	const layout = $derived(savedLayout ?? data.dashboardLayout);
	// The bills card carries the late payments, so once it is hidden the to-do list says them (#1882).
	const todos = $derived(
		layout.hidden.includes('bills')
			? withLateBills(data.todos, data.upcomingBills.overdueCount)
			: data.todos
	);
	const GROUPS = {
		activity: m.dashboard_group_activity(),
		budgets: m.dashboard_group_budgets(),
		upcoming: m.dashboard_group_upcoming()
	};
	const BLOCKS: BlockDescriptions<DashboardBlock> = {
		transactions: {
			label: m.dashboard_recent_transactions_heading(),
			icon: 'transactions',
			group: GROUPS.activity
		},
		analysis: { label: m.dashboard_analysis_heading(), icon: 'pie', group: GROUPS.activity },
		budgets: { label: m.reports_budget_tracking_title(), icon: 'budgets', group: GROUPS.budgets },
		goals: { label: m.savings_goals_title(), icon: 'net-worth', group: GROUPS.budgets },
		bills: { label: m.dashboard_upcoming_title(), icon: 'upcoming-bills', group: GROUPS.upcoming },
		forecast: { label: m.dashboard_forecast_title(), icon: 'trending-up', group: GROUPS.upcoming }
	};
	let editor = $state<ReturnType<typeof measureBlocks>>();
	function openLayoutEditor() {
		const { stacked, rows } = measureBlocks();
		// Only the default page draws the default heights, and not while it draws placeholders.
		editor = { stacked, rows: layout.grid || isNavigatingDashboard ? {} : rows };
	}
	let returnsFromLayout = false;
	function closeLayoutEditor() {
		returnsFromLayout = true;
		editor = undefined;
	}

	let showManualModal = $state(false);
	let manualTransactionCategory = $state('');
	let manualDirection = $state('expense');
	let manualNote = $state('');
	let manualNoteOpen = $state(false);
	let createTransactionSubmitting = $state(false);
	let createTransactionUnconfirmed = $state(false);
	// The answer already there when the form opens belongs to the one before it.
	let formWhileClosed = $state.raw<ActionData>(null);
	const createTransactionError = $derived(
		form === formWhileClosed ? undefined : form?.createTransactionError
	);
	// The page may lack what a lost answer stored. Refreshed once the form is closed: a refresh that
	// fails replaces the whole page, and what is typed with it.
	let createTransactionBehind = false;
	let analysisOpen = $state(false);
	$effect(() => {
		if (form?.createTransactionSuccess) showManualModal = false;
	});

	// #1191: the installed app's shortcut. The address is spent at once, so a reload does not open the
	// dialog again; shallow, because no figure on the page depends on it. Back can still arrive here,
	// through the sign-in page that remembers the shortcut, and must not open what was just closed.
	afterNavigate(({ to, type }) => {
		if (!to || !asksToAddTransaction(to.url)) return;
		const [arrival] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
		showManualModal = !(type === 'enter' && arrival?.type === 'back_forward');
		void goto(resolve('/'), { replace: true, reset: false, shallow: true });
	});

	$effect(() => {
		if (showManualModal) return;
		formWhileClosed = form;
		manualTransactionCategory = '';
		manualDirection = 'expense';
		manualNote = '';
		manualNoteOpen = false;
		createTransactionUnconfirmed = false;
		if (createTransactionBehind) void invalidateAll();
		createTransactionBehind = false;
	});

	/**
	 * Applying a range from the Periode panel.
	 *
	 * `periodQueryOfRange` rather than always writing `period=custom&from=...&to=...`: a range that
	 * IS one of this screen's named periods has to be serialised under that name, because
	 * `server/date-range.ts` derives `comparisonMonth` from the KEY and only for `this-month` and
	 * `last-month`. Flattening every preset to a custom range would take the month-over-month
	 * comparison off this page with nothing saying so. /reports uses the same function, and
	 * `date-range.spec.ts` pins it against the server's own serialiser.
	 */
	function applyPeriod(range: { from: string; to: string }) {
		const query = periodQueryOfRange(range, data.todayIso, REPORTING_PERIOD_PRESET_IDS);
		goto(resolve(`/?${query}` as `/?${string}`));
	}

	/** Clearing goes back to the default period, which is what a dashboard with no `?period=` shows. */
	function resetPeriod() {
		goto(resolve('/'));
	}

	function isNeutralNature(nature: TransactionNature | undefined): boolean {
		return nature === 'transfer' || nature === 'investment';
	}

	function formatDateShort(dateStr: string): string {
		const d = new Date(`${dateStr}T00:00:00.000Z`);
		const monthName = new Intl.DateTimeFormat(getLocale(), {
			month: 'short',
			timeZone: 'UTC'
		}).format(d);
		return `${d.getUTCDate()} ${monthName}`;
	}

	function getTodayDate(): string {
		return new Date().toISOString().slice(0, 10);
	}
</script>

<svelte:head>
	<title>BudgetPilot</title>
	<meta name="description" content={m.dashboard_meta_description()} />
</svelte:head>

<main class="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
	{#if editor}
		<BlockEditor
			page={dashboardBlocks}
			{layout}
			blocks={BLOCKS}
			{...editor}
			{lead}
			{block}
			onsaved={(saved) => {
				savedLayout = saved;
				closeLayoutEditor();
			}}
			oncancel={closeLayoutEditor}
		/>
	{:else}
		{@render dashboard()}
	{/if}
</main>

{#snippet lead()}
	<HeroFigures
		lead={{ label: m.dashboard_kpi_balance_period(), cents: summary.balanceCents }}
		figures={[
			{ label: m.reports_kpi_income(), cents: summary.incomeCents, tone: 'in' },
			{ label: m.reports_kpi_expense(), cents: summary.expenseCents, tone: 'out' }
		]}
	/>
	<TodoList {todos} todayIso={data.todayIso} folded />
{/snippet}

{#snippet dashboard()}
	<!-- Header + period selector -->
	<div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
		<div>
			<div class="flex items-center justify-between gap-1 lg:justify-start">
				<h1 class="text-xl font-bold">{m.nav_dashboard()}</h1>
				{#if showDashboardBody}
					<!-- Negative margins: 44 px beside a title half as tall would move what is under it. -->
					<div
						class="-my-2 -mr-3"
						{@attach (node) => {
							if (!returnsFromLayout) return;
							returnsFromLayout = false;
							node.querySelector('button')?.focus();
						}}
					>
						<Tooltip label={m.layout_edit()} side="below">
							<IconButton label={m.layout_edit()} onclick={openLayoutEditor}>
								<Icon name="edit" class="h-4.5 w-4.5" />
							</IconButton>
						</Tooltip>
					</div>
				{/if}
			</div>
			<p class="mt-1 text-sm text-zinc-500">
				{#if hasDashboardData}
					{data.transactionCount !== 1
						? m.dashboard_transaction_count_many({
								period: period.label,
								count: data.transactionCount
							})
						: m.dashboard_transaction_count_one({
								period: period.label,
								count: data.transactionCount
							})}
				{:else}
					{period.label}
				{/if}
			</p>
		</div>

		<div class="flex flex-col gap-3 lg:shrink-0 lg:items-end lg:gap-2">
			<div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-2">
				<!-- #547. The same Periode panel /transactions mounts, with this screen's own preset
				     set passed as a prop. Before this it was a Select plus a revealed row of two text
				     date boxes: the boxes worked, but there was no calendar anywhere, and the option
				     list was written out here and twice more in reports/+page.svelte.

				     Two mounts rather than one responsive mount, mirroring /transactions: `surface`
				     decides the trigger height (46px on touch, 34px on desktop) and one mount cannot
				     be both, so a single desktop mount would put a 34px target on a phone. -->
				<div class="w-full lg:hidden">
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
				<div class="hidden lg:block lg:w-auto">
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

				<!-- Same gate as the body, not `hasDashboardData`: the onboarding EmptyState below is the
				     only other "/import" call to action on this page, and it renders only when the body
				     does not. Keyed on `hasDashboardData` alone, a user with detected streams but no
				     activity this period got the body, no empty state, and no way to import from the
				     dashboard at all (the top nav goes to /imports, the history page). -->
				{#if showDashboardBody}
					<div class="flex gap-2 lg:contents">
						<Button
							variant="secondary"
							size="field"
							class="flex flex-1 items-center justify-center !border-zinc-200 lg:flex-none lg:!border-zinc-300"
							onclick={() => (showManualModal = true)}
						>
							{m.dashboard_manual_entry()}
						</Button>
						<Button
							href="/import"
							size="field"
							class="flex flex-1 items-center justify-center lg:flex-none"
						>
							{m.dashboard_import()}
						</Button>
					</div>
				{/if}
			</div>
		</div>
	</div>

	<!-- Outside the loading branch: the card keeps its place while another period loads, so its
	     figures can move to the new ones. -->
	{#if showDashboardBody && !leadWithLeftOut}
		<div class="mt-6">
			<HeroFigures
				lead={{ label: m.dashboard_kpi_balance_period(), cents: summary.balanceCents }}
				figures={[
					{ label: m.reports_kpi_income(), cents: summary.incomeCents, tone: 'in' },
					{ label: m.reports_kpi_expense(), cents: summary.expenseCents, tone: 'out' }
				]}
				busy={isNavigatingDashboard}
			/>
		</div>
	{:else if isNavigatingDashboard}
		<!-- No card yet: hold its place, so the page does not jump when the figures arrive. -->
		<div aria-hidden="true" class="skeleton-pulse mt-6 h-47 rounded-3xl bg-zinc-200 lg:h-33"></div>
	{/if}
	{#if isNavigatingDashboard}
		<DashboardSkeleton {layout} />
	{:else}
		<!-- #1423: zeros on an empty period are not figures; the empty state below leads instead. -->
		{#if leadWithLeftOut}
			<!-- #1481: the period counted no row and some were left out. Three zeros in large type
			     read as « no income »; the left-out line takes their place, at body size. -->
			<div class="{cardBase} mt-6 px-5 py-4">
				<LeftOutNotice leftOut={data.leftOut} converted={data.converted} lead={baseUnit.currency} />
			</div>
		{/if}
		<!-- Only when it explains a figure in the tiles above (#212). -->
		{#if data.transfersLeftOutCount > 0}
			<p class="mt-2 text-xs text-zinc-500">{m.totals_linked_transfers_left_out()}</p>
		{/if}
		<!-- #313: outside the empty state's branch on purpose, so a member whose rows are all in
		     another currency reads why the period looks empty. -->
		{#if !leadWithLeftOut}
			<LeftOutNotice leftOut={data.leftOut} converted={data.converted} class="mt-2" />
		{/if}

		<!-- « Nothing to do » is only said of an account that holds something. -->
		{#if todos.length > 0 || showDashboardBody || hasAccountHistory}
			<TodoList {todos} todayIso={data.todayIso} folded={data.todoFolded} />
		{/if}

		{#if !showDashboardBody}
			{#snippet emptyIcon()}
				<Icon name="imports" class="h-5 w-5 text-zinc-400" />
			{/snippet}
			{#if hasAccountHistory}
				<!-- The account HAS data, this period does not. Reached by landing on `/` (default
				     `this-month`) after importing a statement dated outside the current month. The
				     description names the real span rather than saying "another period" and stopping,
				     and it leads with the row count because the state exists to refute "the import
				     failed" — a count refutes that where a date range does not.
				     The action pair is EmptyState's documented `action` snippet, the same two-button
				     shape /reports already uses for its own import + change-period pair. The import
				     link stays reachable here for the reason the header gate above records: this panel
				     is the page's only other "/import" entry point while the body is hidden. -->
				{#snippet otherPeriodIcon()}
					<Icon name="calendar" class="h-5 w-5 text-zinc-400" />
				{/snippet}
				{#snippet otherPeriodAction()}
					<div class="mt-1 flex w-full flex-col items-center gap-2 sm:w-auto sm:flex-row">
						<Button href="/?period=all-time" class="w-full sm:w-auto">
							{m.dashboard_other_period_cta()}
						</Button>
						<Button href="/import" variant="secondary" class="w-full sm:w-auto">
							{m.dashboard_other_period_import_cta()}
						</Button>
					</div>
				{/snippet}
				<EmptyState
					class="mt-6"
					icon={otherPeriodIcon}
					title={m.dashboard_other_period_heading()}
					description={accountSpanDescription}
					action={otherPeriodAction}
				/>
			{:else}
				<EmptyState
					class="mt-6"
					icon={emptyIcon}
					title={m.dashboard_empty_heading()}
					description={m.dashboard_empty_description()}
					ctaLabel={m.dashboard_empty_cta()}
					ctaHref="/import"
					secondaryLabel={m.dashboard_empty_manual_cta()}
					onSecondaryClick={() => (showManualModal = true)}
				/>
				<p class="mt-3 text-center text-xs text-zinc-400">
					{m.dashboard_empty_footer()}
				</p>
			{/if}
		{:else}
			<!-- STATE WITH DATA -->
			{#if layout.hidden.length === dashboardBlocks.names.length}
				<p data-blocks class="mt-6 text-sm text-zinc-500">{m.layout_all_hidden()}</p>
			{:else}
				<BlockGrid class="mt-6 lg:mt-8" page={dashboardBlocks} {layout} {block} />
			{/if}
		{/if}
	{/if}
{/snippet}

<!-- `rows`: the height the member gave it, which decides how much of a list it shows beside other
     cards. Undefined on the default page, where a card is as tall as what it holds. -->
{#snippet block(name: DashboardBlock, rows?: number)}
	{#if name === 'transactions'}
		<!-- Recent transactions -->
		<div class="{cardBase} p-5">
			<div class="flex items-baseline justify-between">
				<h2 class="{sectionTitle} text-zinc-900">
					{m.dashboard_recent_transactions_heading()}
				</h2>
				<a
					class="text-sm font-medium text-zinc-500 hover:text-zinc-700"
					href={resolve('/transactions')}
				>
					{m.dashboard_view_all()}
				</a>
			</div>

			{#if recentTransactions.length > 0}
				<div class="mt-3 divide-y divide-zinc-100">
					{#each recentTransactions as tx, i (tx.id)}
						{@const kind = getTransactionKind(tx)}
						{@const neutral = isNeutralNature(tx.nature)}
						{@const tag = getNatureTag(tx.nature)}
						<div
							class="{i >= 5 ? 'hidden lg:flex' : 'flex'} {i >= rowsThatFit(rows, 72, 68)
								? BESIDE_ONLY_HIDDEN
								: ''} items-center gap-4 py-3.5 lg:py-3"
						>
							<Avatar initials={getInitials(tx.label)} size={32} />
							<div class="min-w-0 flex-1">
								<div class="flex items-center gap-2">
									<span class="truncate text-sm font-medium text-zinc-900">{tx.label}</span>
									{#if tag}
										<span class="shrink-0">
											<Badge tone="neutral" bordered shape="rounded">{tag}</Badge>
										</span>
									{/if}
								</div>
								<!-- min-h-6 RESERVES the badge's own height on this line for every row, split or
								     not — a minimum, never a fixed height (see CLAUDE.md: a fixed one absorbs
								     an overflow invisibly, a minimum lets it grow and stay visible).
								     24px, NOT the 22 the two inert surfaces reserve, and the difference is the
								     whole point: this is the one surface here whose badge is INTERACTIVE, and
								     an interactive badge is a `h-6` button. Reserving 22 measured a real
								     +2px delta between a split row and a plain one — the reservation was
								     undersized by exactly the button's extra height, so the content pushed the
								     row, which is the thing a reservation exists to stop. The 2px is paid by
								     every row equally instead. -->
								<!-- A linked leg wraps its badge under the date rather than truncating the date
								     away at 390 (#1226). A linked leg is never split, so the reservation above
								     is untouched for split rows. -->
								<div
									class="flex min-h-6 min-w-0 items-center gap-x-1.5 gap-y-1 text-xs text-zinc-400"
									class:flex-wrap={tx.linkedAccount !== null}
								>
									<span class="min-w-0 truncate">
										{formatDateShort(tx.date)} · {categoryDisplayName(tx.category)}
									</span>
									{#if tx.splitIndicator}
										<SplitBadge
											parts={badgeParts(tx.splitIndicator)}
											otherCategoryCount={tx.splitIndicator.otherCategoryCount}
											dominantCategory={categoryDisplayName(tx.splitIndicator.dominantCategory)}
											denomination={baseUnit}
											interactive
										/>
									{/if}
									{#if tx.linkedAccount}
										<Badge tone="neutral" bordered shape="rounded" class="shrink-0">
											{m.transfer_pairs_badge({ account: tx.linkedAccount })}
										</Badge>
									{/if}
								</div>
							</div>
							<div
								class="shrink-0 text-sm font-semibold tabular-nums"
								class:text-rose-600={!neutral && kind === 'expense'}
								class:text-emerald-600={!neutral && kind === 'income'}
								class:text-zinc-500={neutral}
							>
								{kind === 'expense' ? '−' : '+'}{formatCents(
									Math.abs(tx.amountCents),
									getLocale(),
									baseUnit
								)}
							</div>
						</div>
					{/each}
				</div>
			{:else}
				<div class="mt-4">
					<p class="text-sm text-zinc-500">{m.dashboard_no_transactions_period()}</p>
					<a
						class="mt-2 inline-block text-sm font-medium text-zinc-500 hover:text-zinc-700"
						href={resolve('/transactions')}
					>
						{m.dashboard_view_all_transactions()}
					</a>
				</div>
			{/if}
		</div>
	{:else if name === 'analysis'}
		<!-- Real analysis (collapsed by default) -->
		<div class={cardBase}>
			<button
				class="flex w-full items-center justify-between px-5 py-4 text-left lg:px-4 lg:py-3"
				onclick={() => (analysisOpen = !analysisOpen)}
				aria-expanded={analysisOpen}
			>
				<span class="text-sm font-semibold text-zinc-900">
					{m.dashboard_analysis_heading()}
				</span>
				<Icon
					name="chevron-down"
					class="h-4 w-4 text-zinc-400 transition-transform duration-150 {analysisOpen
						? 'rotate-180'
						: ''}"
				/>
			</button>

			{#if analysisOpen}
				<div class="grid gap-2.5 border-t border-zinc-100 px-5 py-5 text-sm lg:px-4 lg:py-4">
					<div class="flex items-center justify-between gap-3">
						<span class="text-zinc-600">{m.dashboard_nature_spending()}</span>
						<span class="font-semibold text-zinc-900 tabular-nums">
							{formatCents(natureAnalysis.spendingCents, getLocale(), baseUnit)}
						</span>
					</div>
					<div class="flex items-center justify-between gap-3">
						<span class="text-zinc-600">{m.dashboard_nature_investment()}</span>
						<span class="font-semibold text-zinc-900 tabular-nums">
							{formatCents(natureAnalysis.investmentCents, getLocale(), baseUnit)}
						</span>
					</div>
					<div class="flex items-center justify-between gap-3">
						<span class="text-zinc-600">{m.dashboard_nature_transfer()}</span>
						<span class="font-semibold text-zinc-900 tabular-nums">
							{formatCents(natureAnalysis.transferCents, getLocale(), baseUnit)}
						</span>
					</div>
					<div class="flex items-center justify-between gap-3">
						<span class="text-zinc-600">{m.dashboard_nature_refund()}</span>
						<span class="font-semibold text-zinc-900 tabular-nums">
							{formatCents(natureAnalysis.refundCents, getLocale(), baseUnit)}
						</span>
					</div>
					<div class="flex items-center justify-between gap-3">
						<span class="text-zinc-600">{m.dashboard_nature_fee()}</span>
						<span class="font-semibold text-zinc-900 tabular-nums">
							{formatCents(natureAnalysis.feeCents, getLocale(), baseUnit)}
						</span>
					</div>
					<div class="flex items-center justify-between gap-3">
						<span class="text-zinc-600">{m.dashboard_nature_uncategorized()}</span>
						<span class="font-semibold text-zinc-900 tabular-nums">
							{formatCents(natureAnalysis.uncategorizedCents, getLocale(), baseUnit)}
						</span>
					</div>
				</div>
			{/if}
		</div>
	{:else if name === 'budgets'}
		<!-- Budget tracking -->
		<div class="{cardBase} p-5">
			<div class="flex items-baseline justify-between">
				<h2 class="{sectionTitle} text-zinc-900">
					{m.reports_budget_tracking_title()}
				</h2>
				<a class="text-sm font-medium text-zinc-500 hover:text-zinc-700" href={resolve('/budgets')}>
					{m.dashboard_budget_manage()}
				</a>
			</div>

			{#if !data.budgetSummaryAvailable}
				<p class="mt-3 text-sm text-zinc-400">
					{m.dashboard_budget_unavailable()}
				</p>
			{:else if budgetSummaries.length > 0}
				<div class="mt-3 space-y-3">
					{#each budgetSummaries as cat, i (cat.category)}
						<div class={i >= rowsThatFit(rows, 72, 72) ? BESIDE_ONLY_HIDDEN : ''}>
							<BudgetStatusCard
								variant="plain"
								categoryLabel={categoryDisplayName(cat.category)}
								spentCents={cat.spentCents}
								limitCents={cat.limitCents}
								denomination={baseUnit}
								carriedCents={cat.carriedCents}
							/>
						</div>
					{/each}
				</div>
			{:else}
				<EmptyState
					class="mt-3"
					card={false}
					title={m.dashboard_no_budget()}
					ctaLabel={m.dashboard_create_budget_link()}
					ctaVariant="secondary"
					ctaHref="/budgets"
				/>
			{/if}
		</div>
	{:else if name === 'goals'}
		<!-- Savings goals -->
		<div class="{cardBase} p-5">
			<div class="flex items-baseline justify-between">
				<h2 class="{sectionTitle} text-zinc-900">
					{m.savings_goals_title()}
				</h2>
				{#if data.savingsGoals.length > 0 && data.savingsGoalsOverflowCount > 0}
					<TapLink href="/net-worth">{m.savings_goals_see_all()}</TapLink>
				{/if}
			</div>
			{#if data.savingsGoals.length > 0}
				<div class="mt-3 space-y-3">
					{#each data.savingsGoals as goal, i (goal.id)}
						<div class={i >= rowsThatFit(rows, 72, 92) ? BESIDE_ONLY_HIDDEN : ''}>
							<GoalStatusCard
								variant="plain"
								name={goal.name}
								currentAmountCents={goal.currentAmountCents}
								targetAmountCents={goal.targetAmountCents}
								progressPercent={goal.progressPercent}
								status={goal.status}
								denomination={goal}
							/>
						</div>
					{/each}
				</div>
			{:else}
				{#snippet goalsEmptyIcon()}
					<Icon name="imports" class="h-4 w-4 text-zinc-400" />
				{/snippet}
				<EmptyState
					class="mt-3"
					card={false}
					icon={goalsEmptyIcon}
					title={m.dashboard_goals_empty_title()}
					description={m.dashboard_goals_empty_description()}
					ctaLabel={m.dashboard_goals_empty_cta()}
					ctaVariant="secondary"
					ctaHref="/net-worth"
				/>
			{/if}
		</div>
	{:else if name === 'bills'}
		<!-- Reachable here even when `hasDashboardData` is false — see `showDashboardBody`
		     above (Task 3, B5a). The card itself already renders a dedicated empty state
		     when `!hasStreams`, so no separate gate is needed at this call site. -->
		<UpcomingBillsCard widget={data.upcomingBills} {rows} />
	{:else if name === 'forecast'}
		<div class="{cardBase} p-5">
			<div class="flex items-center">
				<h2 class="{sectionTitle} text-zinc-900">
					{m.dashboard_forecast_title()}
				</h2>
				{#if forecastRangeNote && data.cashFlowForecast.emptyState === null}
					<span class="-my-3 flex"><InfoTip text={forecastRangeNote} /></span>
				{/if}
			</div>
			{#if data.cashFlowForecast.emptyState === null}
				<!-- #1295: the balance leads, the change from today follows. A red change in
				     the headline read as an overdraft while the balance itself stayed positive. -->
				<p class="mt-2 text-xs text-zinc-500">
					{m.dashboard_forecast_kpi_balance_label({ date: forecastEndDateFormatted })}
				</p>
				<div class="@container">
					<p
						class="text-2xl font-semibold tabular-nums {forecastIsNegative
							? 'text-rose-600'
							: 'text-zinc-900'}"
						style:font-size={fitFontSize(1.5, [forecastHeadline])}
					>
						{forecastHeadline}
					</p>
				</div>
				<p class="mt-0.5 text-xs text-zinc-500 tabular-nums">
					{#if forecastRange?.state === 'range'}
						{m.dashboard_forecast_expected({
							balance: forecastEndFormatted,
							change: forecastDeltaFormatted
						})}
					{:else}
						{m.dashboard_forecast_change_from_today({ amount: forecastDeltaFormatted })}
					{/if}
				</p>
				<div class="mt-3">
					<CashFlowForecastChart
						days={data.cashFlowForecast.days}
						todayIndex={data.cashFlowForecast.todayIndex}
						hasBalanceAnchor={data.cashFlowForecast.hasBalanceAnchor}
						range={forecastRange?.state === 'range' ? forecastRange : null}
					/>
				</div>
			{:else}
				<!-- NO ACTION on either empty state, and that is the fix rather than an omission
				     (#202). See the twin comment in `src/routes/reports/+page.svelte`: both used to
				     offer `/reports#annexe-recurrences`, which renders behind
				     `{#if report.recurringPayments.length > 0}` on that page, from a list
				     anti-correlated with the state offering the link. The one action an empty state
				     offered did nothing, and giving the anchor a stable target would move the dead
				     end rather than remove it. The copy carries it instead. -->
				{#if data.cashFlowForecast.emptyState === 'all-stale'}
					<EmptyState
						class="mt-3"
						card={false}
						title={m.dashboard_forecast_stale_title()}
						description={m.dashboard_forecast_stale_description()}
					/>
				{:else}
					<EmptyState
						class="mt-3"
						card={false}
						title={m.dashboard_forecast_empty_title()}
						description={m.dashboard_forecast_empty_description()}
					/>
				{/if}
			{/if}
		</div>
	{/if}
{/snippet}

<!-- Modal: manual entry -->
<Modal
	open={showManualModal}
	title={m.dashboard_manual_modal_title()}
	description={m.dashboard_manual_modal_description()}
	variant="compact"
	busy={createTransactionSubmitting}
	onClose={() => (showManualModal = false)}
>
	<!-- Visible mobile title: Modal's default header goes sr-only below lg
	     (see variant="compact"). Marked aria-hidden to avoid double-announcing
	     alongside that sr-only header, which already carries the dialog's accessible name. -->
	<p class="mb-4 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
		{m.dashboard_manual_modal_title()}
	</p>
	<form
		class="grid gap-3"
		method="POST"
		action="?/createTransaction"
		use:enhance={() => {
			createTransactionSubmitting = true;
			return async ({ result, update }) => {
				createTransactionUnconfirmed = result.type === 'error';
				// The form stays open as typed, with its key.
				if (createTransactionUnconfirmed) createTransactionBehind = true;
				else await update();
				createTransactionSubmitting = false;
			};
		}}
	>
		<FormKey />
		<label class="grid gap-1 text-sm font-medium">
			{m.dashboard_field_date()}
			<input
				class="{inputBase} !bg-zinc-50 lg:!bg-white"
				name="date"
				type="date"
				value={getTodayDate()}
				required
			/>
		</label>
		<label class="grid gap-1 text-sm font-medium">
			{m.dashboard_field_label()}
			<input
				class="{inputBase} !bg-zinc-50 lg:!bg-white"
				name="label"
				type="text"
				maxlength="120"
				placeholder={m.dashboard_field_label_placeholder()}
				required
			/>
		</label>
		<div class="grid grid-cols-2 gap-3">
			<label class="grid gap-1 text-sm font-medium">
				{m.bills_schedule_type()}
				<Select
					name="direction"
					bind:value={manualDirection}
					options={flowDirectionOptions()}
					ariaLabel={m.bills_schedule_type()}
					class="!bg-zinc-50 lg:!bg-white"
				/>
			</label>
			<MoneyInput
				name="amount"
				label={m.dashboard_field_amount()}
				placeholder={m.dashboard_field_amount_placeholder()}
				allowZero={false}
				labelClass="text-sm font-medium"
				wrapperClass="!gap-1"
				currency={data.manualEntryCurrency}
				inputClass="!bg-zinc-50 lg:!bg-white"
			/>
		</div>
		<label class="grid gap-1 text-sm font-medium">
			{m.budgets_field_category()}
			<Combobox
				name="category"
				value={manualTransactionCategory}
				options={data.categoryOptions.map((c) => ({ value: c, label: categoryDisplayName(c) }))}
				placeholder={m.dashboard_category_placeholder()}
				ariaLabel={m.budgets_field_category()}
				triggerClass="!bg-zinc-50 lg:!bg-white"
				onValueChange={(v) => (manualTransactionCategory = v)}
				required
			/>
		</label>
		<!-- Behind a button: the form stays as short as what a transaction needs. -->
		{#if manualNoteOpen}
			<label class="grid gap-1 text-sm font-medium">
				{m.transactions_notes_heading()}
				<NoteField
					name="note"
					bind:value={manualNote}
					class="!bg-zinc-50 font-normal lg:!bg-white"
					{@attach (node: HTMLElement) => node.focus()}
				/>
			</label>
		{:else}
			<TapLink class="gap-1.5 justify-self-start" onclick={() => (manualNoteOpen = true)}>
				<Icon name="add" class="h-4 w-4" />
				{m.transactions_note_add()}
			</TapLink>
		{/if}
		{#if createTransactionUnconfirmed || createTransactionError}
			<!-- `AlertBanner variant="error"` rather than a red paragraph, because a refused save that
			     only changes colour is not perceivable to a screen-reader user: the banner carries
			     `aria-live="assertive"`, a hand-rolled `<p>` carries nothing. This is the surface the
			     category field's refusal now arrives on — see `Combobox.svelte`'s `required`. -->
			<AlertBanner variant="error">
				{createTransactionUnconfirmed ? m.form_error_unconfirmed() : createTransactionError}
			</AlertBanner>
		{/if}
		<div class="flex gap-2 border-t border-zinc-100 pt-3 lg:justify-end">
			<TapLink
				class="flex-1 justify-center lg:flex-none"
				onclick={() => (showManualModal = false)}
				disabled={createTransactionSubmitting}
			>
				{m.common_cancel()}
			</TapLink>
			<Button
				type="submit"
				class="flex-1 lg:flex-none"
				size="sm"
				loading={createTransactionSubmitting}
			>
				{m.dashboard_submit_add()}
			</Button>
		</div>
	</form>
</Modal>
