<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatCents, formatBudgetDelta } from '$lib/domain/budget';
	import { widthClass } from '$lib/domain/widthClass';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { DashboardInsights } from '$lib/server/dashboard/insights';
	import Badge from '$lib/components/ui/Badge.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import * as m from '$lib/paraglide/messages';
	import { pressable } from '$lib/press';
	import { pressSurface, pressTransition, transitionHover } from '$lib/styles';
	import { baseDenomination } from '$lib/money/baseDenomination';

	let { insights }: { insights: DashboardInsights } = $props();

	// #1451: every figure here is a total, in the member's base.
	const baseUnit = $derived(baseDenomination());

	// The two compact rows are whole-row links, as ListCard's: the sentence takes the width a
	// separate text link held (208 to 268 px at 390, #1021 I3), and the target is the full row.
	const rowLink = `flex min-h-11 items-center gap-3 px-4 py-2.5 hover:bg-zinc-50 active:bg-zinc-100 ${transitionHover} ${pressTransition} ${pressSurface} focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset`;

	const insightsHasContent = $derived(
		insights.alerts.length > 0 ||
			insights.changedCharge !== null ||
			insights.unusualSpending !== null ||
			insights.uncategorizedCount > 0
	);
	const totalAlertCount = $derived(insights.alerts.length + insights.alertOverflowCount);
	const worstAlertStatus = $derived(
		insights.alerts.some((alert) => alert.status === 'over_budget') ? 'over_budget' : 'near_limit'
	);

	// Collapsed by default on every breakpoint — identical mobile/desktop behavior.
	let insightsOpen = $state(false);

	// The usual amount is exact to the cent, unlike the bills card's euro-rounded range: rounding
	// could print the same figure on both sides of the change this line reports.
	function usualAmount(minCents: number, maxCents: number) {
		return minCents === maxCents
			? formatCents(minCents, getLocale(), baseUnit)
			: m.bills_amount_range({
					min: formatCents(minCents, getLocale(), baseUnit),
					max: formatCents(maxCents, getLocale(), baseUnit)
				});
	}

	function categoryHref(category: string) {
		return resolve(
			`/transactions?category=${encodeURIComponent(category)}` as `/transactions?${string}`
		);
	}
</script>

{#if insightsHasContent}
	<section class="mt-6">
		<div class="flex items-center justify-between gap-2">
			<button
				type="button"
				class="flex min-h-11 flex-1 items-center gap-2"
				onclick={() => (insightsOpen = !insightsOpen)}
				aria-expanded={insightsOpen}
				aria-controls="dashboard-insights-content"
			>
				<span class="text-sm font-semibold tracking-tight text-zinc-900">
					{m.dashboard_insights_heading()}
				</span>
				{#if insights.alerts.length > 0}
					<Badge tone={worstAlertStatus === 'over_budget' ? 'danger' : 'warning'}>
						{m.dashboard_insights_alert_badge({ count: totalAlertCount })}
					</Badge>
				{/if}
				<svg
					class="ml-auto h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150"
					class:rotate-180={insightsOpen}
					viewBox="0 0 20 20"
					fill="none"
					aria-hidden="true"
				>
					<path
						d="M5.5 7.5 10 12l4.5-4.5"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				</svg>
			</button>
			{#if insights.alertOverflowCount > 0 && insightsOpen}
				<div class="shrink-0">
					<TapLink href="/budgets">{m.dashboard_insights_see_all()}</TapLink>
				</div>
			{/if}
		</div>

		<div id="dashboard-insights-content" class={insightsOpen ? '' : 'hidden'}>
			{#if insights.alerts.length > 0}
				<div class="mt-3 grid gap-3 sm:grid-cols-2">
					{#each insights.alerts as alert, alertIndex (alert.category)}
						{@const usagePercentage = Math.min((alert.spentCents / alert.limitCents) * 100, 100)}
						{@const delta = formatBudgetDelta(alert.spentCents, alert.limitCents, baseUnit)}
						<div
							class="rounded-3xl border p-4 lg:rounded-lg {alert.status === 'over_budget'
								? 'border-rose-200 bg-rose-50/50'
								: 'border-amber-200 bg-amber-50/50'}"
						>
							<div class="flex items-start justify-between gap-3">
								<span class="text-sm font-semibold text-zinc-900">
									{categoryDisplayName(alert.category)}
								</span>
								<span
									class="shrink-0 text-sm font-semibold tabular-nums"
									class:text-rose-600={alert.status === 'over_budget'}
									class:text-amber-600={alert.status === 'near_limit'}
								>
									{delta.text}
								</span>
							</div>
							<p class="mt-1 text-xs text-zinc-500">
								{formatCents(alert.spentCents, getLocale(), baseUnit)} / {formatCents(
									alert.limitCents,
									getLocale(),
									baseUnit
								)}
								{#if alert.remainingDays !== null}
									· {alert.remainingDays !== 1
										? m.dashboard_insights_days_left_many({ count: alert.remainingDays })
										: m.dashboard_insights_days_left_one({ count: alert.remainingDays })}
									{#if alert.dailyPaceCents !== null}
										{m.dashboard_insights_daily_pace({
											pace: formatCents(alert.dailyPaceCents, getLocale(), baseUnit)
										})}
									{/if}
								{/if}
							</p>
							<div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
								<div
									class="h-full rounded-full {widthClass(usagePercentage)}"
									class:bg-rose-500={alert.status === 'over_budget'}
									class:bg-amber-400={alert.status === 'near_limit'}
								></div>
							</div>
							{#if alert.topExpenses.length > 0}
								<p
									id="alert-top-expenses-{alertIndex}"
									class="mt-3 text-xs font-medium text-zinc-500"
								>
									{m.dashboard_insights_top_expenses()}
								</p>
								<ul class="mt-1" aria-labelledby="alert-top-expenses-{alertIndex}">
									{#each alert.topExpenses as expense, index (index)}
										<li class="flex items-baseline gap-3 py-1 text-sm">
											<span class="min-w-0 flex-1 truncate text-zinc-900" title={expense.label}>
												{expense.label}
											</span>
											<span class="shrink-0 text-xs text-zinc-500 tabular-nums">
												{formatShortDate(expense.date, getLocale())}
											</span>
											<span class="w-20 shrink-0 text-right font-medium text-zinc-900 tabular-nums">
												{formatCents(expense.amountCents, getLocale(), baseUnit)}
											</span>
										</li>
									{/each}
								</ul>
							{/if}
							<div class="mt-3 flex justify-end">
								<a
									class="rounded-full px-3 py-1.5 text-sm font-medium"
									class:bg-rose-100={alert.status === 'over_budget'}
									class:text-rose-700={alert.status === 'over_budget'}
									class:bg-amber-100={alert.status === 'near_limit'}
									class:text-amber-800={alert.status === 'near_limit'}
									href={categoryHref(alert.category)}
								>
									{m.dashboard_insights_view_category()}
								</a>
							</div>
						</div>
					{/each}
				</div>
			{/if}

			{#if insights.changedCharge || insights.unusualSpending || insights.uncategorizedCount > 0}
				<div
					class="mt-3 divide-y divide-zinc-100 overflow-hidden rounded-lg border border-zinc-200"
				>
					{#if insights.changedCharge}
						{@const charge = insights.changedCharge}
						<!-- The charges themselves, the previous amounts beside the new one. By id, like Upcoming
						     bills' stream link: no merchant string in the address bar or a proxy log. By then
						     Upcoming bills itself lists the stream as dormant, so it is not the target (#1021). -->
						<a
							use:pressable
							class={rowLink}
							href={resolve(
								`/transactions?ids=${encodeURIComponent(charge.transactionIds.join(','))}` as `/transactions?${string}`
							)}
						>
							<!-- Repeat: a recurring charge (Lucide's « repeat », the stroke of the row's other icons). -->
							<svg
								class="h-4 w-4 shrink-0 text-zinc-400"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.7"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="m17 2 4 4-4 4" />
								<path d="M3 11v-1a4 4 0 0 1 4-4h14" />
								<path d="m7 22-4-4 4-4" />
								<path d="M21 13v1a4 4 0 0 1-4 4H3" />
							</svg>
							<div class="min-w-0 flex-1 text-sm text-zinc-600">
								{m.dashboard_insights_changed_charge({
									merchant: charge.label,
									amount: formatCents(charge.amountCents, getLocale(), baseUnit),
									date: formatShortDate(charge.date, getLocale())
								})}
								<!-- inline-block: the comparison wraps as one unit, never « (€13.49 » alone at a line end. -->
								<span class="inline-block text-zinc-500">
									{m.dashboard_insights_changed_charge_detail({
										usual: usualAmount(charge.usualMinCents, charge.usualMaxCents),
										count: charge.usualCount
									})}
								</span>
							</div>
							<!-- Chevron right: you leave this surface (ManageTagsFooter's). -->
							<svg
								class="h-4 w-4 shrink-0 text-zinc-400"
								viewBox="0 0 20 20"
								fill="none"
								aria-hidden="true"
							>
								<path
									d="M7.5 5.5 12 10l-4.5 4.5"
									stroke="currentColor"
									stroke-width="1.5"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						</a>
					{/if}
					{#if insights.unusualSpending}
						{@const spending = insights.unusualSpending}
						<a use:pressable class={rowLink} href={categoryHref(spending.category)}>
							<svg
								class="h-4 w-4 shrink-0 text-zinc-400"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.7"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="m3 17 6-6 4 4 8-8" />
								<path d="M17 7h4v4" />
							</svg>
							<div class="min-w-0 flex-1 text-sm text-zinc-600">
								{m.dashboard_insights_unusual_spending({
									category: categoryDisplayName(spending.category),
									percent: Math.round(spending.increasePercentage),
									months: spending.baselineMonths
								})}
								<span class="inline-block text-zinc-500">
									{m.dashboard_insights_unusual_spending_detail({
										current: formatCents(spending.currentCents, getLocale(), baseUnit),
										baseline: formatCents(spending.baselineCents, getLocale(), baseUnit)
									})}
								</span>
							</div>
							<!-- Chevron right: you leave this surface (ManageTagsFooter's). -->
							<svg
								class="h-4 w-4 shrink-0 text-zinc-400"
								viewBox="0 0 20 20"
								fill="none"
								aria-hidden="true"
							>
								<path
									d="M7.5 5.5 12 10l-4.5 4.5"
									stroke="currentColor"
									stroke-width="1.5"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						</a>
					{/if}
					{#if insights.uncategorizedCount > 0}
						<a use:pressable class={rowLink} href={resolve('/transactions?type=classify')}>
							<svg
								class="h-4 w-4 shrink-0 text-zinc-400"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.7"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="M22 12h-6l-2 3h-4l-2-3H2" />
								<path
									d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z"
								/>
							</svg>
							<div class="min-w-0 flex-1 text-sm text-zinc-600">
								<span class="font-medium text-zinc-900">
									{insights.uncategorizedCount !== 1
										? m.dashboard_insights_uncategorized_many({
												count: insights.uncategorizedCount
											})
										: m.dashboard_insights_uncategorized_one({
												count: insights.uncategorizedCount
											})}
								</span>
								<span class="text-zinc-500">{m.dashboard_insights_uncategorized_hint()}</span>
							</div>
							<!-- Chevron right: you leave this surface (ManageTagsFooter's). -->
							<svg
								class="h-4 w-4 shrink-0 text-zinc-400"
								viewBox="0 0 20 20"
								fill="none"
								aria-hidden="true"
							>
								<path
									d="M7.5 5.5 12 10l-4.5 4.5"
									stroke="currentColor"
									stroke-width="1.5"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						</a>
					{/if}
				</div>
			{/if}
		</div>
	</section>
{/if}
