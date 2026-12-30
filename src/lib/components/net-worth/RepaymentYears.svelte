<script lang="ts">
	import { fade } from 'svelte/transition';
	import Icon from '$lib/components/ui/Icon.svelte';
	import SplitBar from '$lib/components/ui/SplitBar.svelte';
	import { formatCents } from '$lib/money/display';
	import { formatMonthLabel, formatShortDate } from '$lib/domain/dateFormat';
	import { loanYears, type LoanPayment } from '$lib/domain/loan';
	import type { Denomination } from '$lib/domain/money';
	import { MOTION, easeOut, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, sectionTitle, tableHead } from '$lib/styles';

	/** What is left to pay on a debt, one line a year, each opening on its payments. */
	let {
		coming,
		denomination,
		byMonth = false
	}: {
		coming: readonly LoanPayment[];
		denomination: Denomination;
		/** A plan is paid any day of its month, so no day is written. */
		byMonth?: boolean;
	} = $props();

	const years = $derived(loanYears(coming));
	const widest = $derived(
		years.reduce((max, year) => Math.max(max, year.principalCents + year.interestCents), 0)
	);
	const amount = (cents: number) => formatCents(cents, getLocale(), denomination);
	let openYear = $state<string | null>(null);
</script>

<div class="{cardBase} overflow-hidden">
	<div class="flex items-baseline justify-between gap-4 px-5 pt-5 pb-2">
		<h2 class={sectionTitle}>{m.loan_years()}</h2>
		<span class="text-xs text-zinc-500">{m.loan_left_after()}</span>
	</div>
	<ul class="divide-y divide-zinc-100">
		{#each years as year (year.year)}
			{@const open = openYear === year.year}
			<li>
				<button
					type="button"
					aria-expanded={open}
					aria-controls="loan-year-{year.year}"
					class="grid min-h-14 w-full grid-cols-[2.75rem_1fr_auto_1rem] items-center gap-3 px-5 text-left text-sm hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none focus-visible:ring-inset lg:gap-6"
					onclick={() => (openYear = open ? null : year.year)}
				>
					<span class="font-medium tabular-nums">{year.year}</span>
					<SplitBar
						kept={year.principalCents}
						cost={year.interestCents}
						of={widest}
						label={m.loan_split_aria({
							principal: amount(year.principalCents),
							interest: amount(year.interestCents)
						})}
					/>
					<span class="min-w-24 text-right font-semibold tabular-nums">
						{amount(year.balanceCents)}
					</span>
					<Icon
						name="chevron-right"
						class="size-4 text-zinc-500 transition-[rotate] duration-150 motion-reduce:transition-none {open
							? 'rotate-90'
							: ''}"
					/>
				</button>
				<div id="loan-year-{year.year}">
					{#if open}
						<!-- The rows are in place at once and only their ink comes in: opened often, it
						     must answer without pushing the page (DESIGN.md, Motion). -->
						<div
							class="px-5 pb-4"
							in:fade={{ duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}
						>
							<table class="w-full text-xs tabular-nums sm:text-sm">
								<thead class={tableHead}>
									<tr>
										<th scope="col" class="py-2">{m.loan_date()}</th>
										<th scope="col" class="py-2 pl-2 text-right">{m.loan_principal()}</th>
										<th scope="col" class="py-2 pl-2 text-right">{m.loan_interest()}</th>
										<th scope="col" class="py-2 pl-2 text-right">{m.loan_left_after()}</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-zinc-100">
									{#each year.payments as row (row.date)}
										<tr>
											<td class="py-2">
												{byMonth
													? formatMonthLabel(row.date.slice(0, 7), getLocale())
													: formatShortDate(row.date, getLocale(), true)}
											</td>
											<td class="py-2 pl-2 text-right">{amount(row.principalCents)}</td>
											<td class="py-2 pl-2 text-right">{amount(row.interestCents)}</td>
											<td class="py-2 pl-2 text-right">{amount(row.balanceCents)}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
</div>
