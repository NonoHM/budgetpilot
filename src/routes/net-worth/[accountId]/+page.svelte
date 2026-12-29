<script lang="ts">
	import { fade } from 'svelte/transition';
	import { resolve } from '$app/paths';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import AccountDialog from '$lib/components/net-worth/AccountDialog.svelte';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import HeroFigures from '$lib/components/ui/HeroFigures.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import RollingAmount from '$lib/components/ui/RollingAmount.svelte';
	import SplitBar from '$lib/components/ui/SplitBar.svelte';
	import { formatCents } from '$lib/domain/budget';
	import { formatMonthLabel, formatShortDate } from '$lib/domain/dateFormat';
	import { loanYears } from '$lib/domain/loan';
	import { loanOutlook } from '$lib/domain/loanTracking';
	import { MOTION, easeOut, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, pageShell, pageTitle, sectionTitle, tableHead } from '$lib/styles';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const outlook = $derived(loanOutlook(data.from, data.terms, data.today));
	const next = $derived(outlook?.coming[0]);
	const years = $derived(loanYears(outlook?.coming ?? []));
	const widest = $derived(
		years.reduce((max, year) => Math.max(max, year.principalCents + year.interestCents), 0)
	);
	const amount = (cents: number) => formatCents(cents, getLocale(), data.account);
	const formError = $derived(form && 'error' in form ? form.error : undefined);
	let openYear = $state<string | null>(null);
	let editing = $state(false);
</script>

<svelte:head><title>{data.account.name} - BudgetPilot</title></svelte:head>

{#snippet part(label: string, cents: number, dot: string, end = false)}
	<div class={end ? 'text-right' : ''}>
		<dt class="flex items-center gap-1.5 text-zinc-500 {end ? 'justify-end' : ''}">
			<span class="size-2 rounded-full {dot}"></span>{label}
		</dt>
		<dd class="font-semibold tabular-nums"><RollingAmount {cents} text={amount(cents)} /></dd>
	</div>
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-4xl space-y-6">
		<div>
			<BackLink href={resolve('/net-worth')} label={m.nav_net_worth()} />
			<div class="flex items-center justify-between gap-4">
				<h1 class="{pageTitle} min-w-0 truncate">{data.account.name}</h1>
				<IconButton label={m.common_edit()} onclick={() => (editing = true)}>
					<Icon name="edit" />
				</IconButton>
			</div>
		</div>
		{#if formError && !editing}
			<AlertBanner variant="error">{formError}</AlertBanner>
		{/if}
		<div>
			<HeroFigures
				denomination={data.account}
				lead={{ label: m.loan_left(), cents: data.account.balanceCents }}
				figures={outlook && next
					? [
							{
								label: m.loan_end_label(),
								text: formatMonthLabel(outlook.end.slice(0, 7), getLocale())
							},
							{ label: m.loan_found_interest(), cents: outlook.interestCents, tone: 'out' }
						]
					: []}
			/>
			<p class="mt-1 flex items-center px-5 text-xs text-zinc-500 lg:px-8">
				{m.loan_since({ date: formatShortDate(data.from.day, getLocale()) })}
				<InfoTip text={m.loan_since_info()} />
			</p>
		</div>

		{#if !outlook}
			<AlertBanner variant="warning">{m.loan_never()}</AlertBanner>
		{:else if !next}
			<AlertBanner variant="success">{m.loan_repaid()}</AlertBanner>
		{:else}
			<div class="{cardBase} p-5">
				<div class="flex items-baseline justify-between gap-4">
					<h2 class={sectionTitle}>{m.loan_next_heading()}</h2>
					<span class="text-sm text-zinc-500">{formatShortDate(next.date, getLocale())}</span>
				</div>
				<div class="mt-1 text-2xl font-semibold tabular-nums">
					<RollingAmount
						cents={next.principalCents + next.interestCents}
						text={amount(next.principalCents + next.interestCents)}
					/>
				</div>
				<SplitBar class="mt-4" thick kept={next.principalCents} cost={next.interestCents} />
				<dl class="mt-3 flex justify-between gap-4 text-sm">
					{@render part(m.loan_principal(), next.principalCents, 'bg-zinc-800')}
					{@render part(m.loan_interest(), next.interestCents, 'bg-rose-400', true)}
				</dl>
			</div>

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
														<td class="py-2">{formatShortDate(row.date, getLocale(), true)}</td>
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
		{/if}
	</section>
</main>

{#if editing}
	<AccountDialog
		account={data.account}
		connected={data.connected}
		openLoan
		base={data.base}
		today={data.today}
		error={formError}
		onClose={() => (editing = false)}
	/>
{/if}
