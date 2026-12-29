<script lang="ts">
	import { resolve } from '$app/paths';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import HeroFigures from '$lib/components/ui/HeroFigures.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import { formatCents } from '$lib/domain/budget';
	import { formatMonthLabel, formatShortDate } from '$lib/domain/dateFormat';
	import { loanBalanceAt, loanSchedule, loanYears } from '$lib/domain/loan';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, pageShell, pageTitle, sectionTitle, tableHead } from '$lib/styles';

	let { data } = $props();

	const schedule = $derived(
		loanSchedule(data.account.balanceCents, data.balanceDate, data.terms) ?? []
	);
	const left = $derived(loanBalanceAt(data.account.balanceCents, schedule, data.today));
	const coming = $derived(schedule.filter((payment) => payment.date > data.today));
	const next = $derived(coming[0]);
	const years = $derived(loanYears(coming));
	const widest = $derived(Math.max(...years.map((y) => y.principalCents + y.interestCents)));
	const amount = (cents: number) => formatCents(cents, getLocale(), data.account);
	let openYear = $state<string | null>(null);
	const share = (part: number, whole: number) => `${(part / whole) * 100}%`;
</script>

<svelte:head><title>{data.account.name} - BudgetPilot</title></svelte:head>

{#snippet split(principal: number, interest: number, whole: number, height: string)}
	<div class="flex gap-0.5 {height}" aria-hidden="true">
		<div class="rounded-l-full bg-zinc-800" style:width={share(principal, whole)}></div>
		<div class="rounded-r-full bg-rose-400" style:width={share(interest, whole)}></div>
	</div>
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-4xl space-y-6">
		<div>
			<BackLink href={resolve('/net-worth')} label={m.nav_net_worth()} />
			<div class="flex items-center justify-between gap-4">
				<h1 class="{pageTitle} min-w-0 truncate">{data.account.name}</h1>
				<IconButton label={m.common_edit()}><Icon name="edit" /></IconButton>
			</div>
		</div>
		<div>
			<HeroFigures
				denomination={data.account}
				lead={{ label: m.loan_left(), cents: left }}
				figures={[
					{
						label: m.loan_end_label(),
						text: formatMonthLabel(schedule.at(-1)!.date.slice(0, 7), getLocale())
					},
					{
						label: m.loan_found_interest(),
						cents: coming.reduce((sum, row) => sum + row.interestCents, 0),
						tone: 'out'
					}
				]}
			/>
			<p class="mt-1 flex items-center px-5 text-xs text-zinc-500 lg:px-8">
				{m.loan_since({ date: formatShortDate(data.balanceDate, getLocale()) })}
				<InfoTip text={m.loan_since_info()} />
			</p>
		</div>

		<div class="{cardBase} p-5">
			<div class="flex items-baseline justify-between gap-4">
				<h2 class={sectionTitle}>{m.loan_next_heading()}</h2>
				<span class="text-sm text-zinc-500">{formatShortDate(next.date, getLocale())}</span>
			</div>
			<div class="mt-1 text-2xl font-semibold tabular-nums">
				{amount(next.principalCents + next.interestCents)}
			</div>
			<div class="mt-4">
				{@render split(
					next.principalCents,
					next.interestCents,
					next.principalCents + next.interestCents,
					'h-2.5'
				)}
			</div>
			<dl class="mt-3 flex justify-between gap-4 text-sm">
				<div>
					<dt class="flex items-center gap-1.5 text-zinc-500">
						<span class="size-2 rounded-full bg-zinc-800"></span>{m.loan_principal()}
					</dt>
					<dd class="font-semibold tabular-nums">{amount(next.principalCents)}</dd>
				</div>
				<div class="text-right">
					<dt class="flex items-center justify-end gap-1.5 text-zinc-500">
						<span class="size-2 rounded-full bg-rose-400"></span>{m.loan_interest()}
					</dt>
					<dd class="font-semibold tabular-nums">{amount(next.interestCents)}</dd>
				</div>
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
							class="grid min-h-14 w-full grid-cols-[2.75rem_1fr_auto_1rem] items-center gap-3 px-5 text-left text-sm hover:bg-zinc-50 lg:gap-6"
							onclick={() => (openYear = open ? null : year.year)}
						>
							<span class="font-medium tabular-nums">{year.year}</span>
							{@render split(year.principalCents, year.interestCents, widest, 'h-2')}
							<span class="min-w-24 text-right font-semibold tabular-nums">
								{amount(year.balanceCents)}
							</span>
							<Icon
								name="chevron-right"
								class="size-4 text-zinc-500 transition-[rotate] duration-150 {open
									? 'rotate-90'
									: ''}"
							/>
						</button>
						{#if open}
							<div class="px-5 pb-4">
								<table class="w-full text-xs tabular-nums sm:text-sm">
									<thead class={tableHead}>
										<tr>
											<th class="py-2">{m.loan_date()}</th>
											<th class="py-2 text-right">{m.loan_principal()}</th>
											<th class="py-2 text-right">{m.loan_interest()}</th>
											<th class="py-2 text-right">{m.loan_left_after()}</th>
										</tr>
									</thead>
									<tbody class="divide-y divide-zinc-100">
										{#each year.payments as row (row.date)}
											<tr>
												<td class="py-2">{formatShortDate(row.date, getLocale())}</td>
												<td class="py-2 text-right">{amount(row.principalCents)}</td>
												<td class="py-2 text-right">{amount(row.interestCents)}</td>
												<td class="py-2 text-right">{amount(row.balanceCents)}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</div>
	</section>
</main>
