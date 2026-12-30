<script lang="ts">
	import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
	import { resolve } from '$app/paths';
	import { formatCents, formatBudgetDelta } from '$lib/money/display';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { DashboardInsights } from '$lib/server/dashboard/insights';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import * as m from '$lib/paraglide/messages';
	import { pressable } from '$lib/press';
	import { pressSurface, pressTransition, transitionHover, sectionTitle } from '$lib/styles';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import Icon from './ui/Icon.svelte';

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
		<!-- #1295: open on arrival. What needs review was hidden behind a toggle, and the toggle
		     was the only thing on the dashboard asking for attention (YNAB's Home leads with it). -->
		<div class="flex min-h-11 items-center justify-between gap-2">
			<h2 class="{sectionTitle} text-zinc-900">
				{m.dashboard_insights_heading()}
			</h2>
			{#if insights.alertOverflowCount > 0}
				<div class="shrink-0">
					<TapLink href="/budgets">{m.dashboard_insights_see_all()}</TapLink>
				</div>
			{/if}
		</div>

		<div>
			{#if insights.alerts.length > 0}
				<div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
					{#each insights.alerts as alert, alertIndex (alert.category)}
						{@const usagePercentage = Math.min((alert.spentCents / alert.limitCents) * 100, 100)}
						{@const delta = formatBudgetDelta(alert.spentCents, alert.limitCents, baseUnit)}
						<div
							class="rounded-3xl border p-4 lg:rounded-lg {alert.status === 'over_budget'
								? 'border-rose-200 bg-rose-50/50'
								: 'border-amber-200 bg-amber-50/50'}"
						>
							<div class="flex flex-wrap items-start justify-between gap-x-1">
								<!-- The name keeps 5 rem at least: past that the amount takes its own line (#1744). -->
								<span class="flex-[1_0_5rem] text-sm font-semibold text-zinc-900">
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
							<ProgressBar
								class="mt-2"
								percent={usagePercentage}
								tone={alert.status === 'over_budget' ? 'danger' : 'warning'}
							/>
							<!-- #1295: the contributors fold behind their own label, so two alerts open on arrival
							     do not push the rest of the dashboard a screen down at 390. The link sits beside
							     the summary, never inside it: a link in a summary is a nested control. -->
							<div class="relative mt-2 flex min-h-11 justify-end">
								{#if alert.topExpenses.length > 0}
									<details class="group w-full">
										<summary
											class="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 text-sm font-medium text-zinc-700 [&::-webkit-details-marker]:hidden"
										>
											<span id="alert-top-expenses-{alertIndex}">
												{m.dashboard_insights_top_expenses()}
											</span>
											<Icon
												name="chevron-down"
												class="h-4 w-4 transition-transform duration-150 group-open:rotate-180"
											/>
										</summary>
										<ul class="mt-1" aria-labelledby="alert-top-expenses-{alertIndex}">
											{#each alert.topExpenses as expense, index (index)}
												<li class="flex items-baseline gap-3 py-1 text-sm">
													<span class="min-w-0 flex-1 truncate text-zinc-900" title={expense.label}>
														{expense.label}
													</span>
													<span class="shrink-0 text-xs text-zinc-500 tabular-nums">
														{formatShortDate(expense.date, getLocale())}
													</span>
													<span
														class="min-w-20 shrink-0 text-right font-medium text-zinc-900 tabular-nums"
													>
														{formatCents(expense.amountCents, getLocale(), baseUnit)}
													</span>
												</li>
											{/each}
										</ul>
									</details>
								{/if}
								<a
									class="absolute top-1.5 right-0 rounded-full px-3 py-1.5 text-sm font-medium"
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
							<Icon name="repeat" class="h-4 w-4 shrink-0 text-zinc-400" />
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
							<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400" />
						</a>
					{/if}
					{#if insights.unusualSpending}
						{@const spending = insights.unusualSpending}
						<a use:pressable class={rowLink} href={categoryHref(spending.category)}>
							<Icon name="trending-up" class="h-4 w-4 shrink-0 text-zinc-400" />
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
							<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400" />
						</a>
					{/if}
					{#if insights.uncategorizedCount > 0}
						<a use:pressable class={rowLink} href={resolve('/transactions?type=classify')}>
							<Icon name="inbox" class="h-4 w-4 shrink-0 text-zinc-400" />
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
							<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-zinc-400" />
						</a>
					{/if}
				</div>
			{/if}
		</div>
	</section>
{/if}
