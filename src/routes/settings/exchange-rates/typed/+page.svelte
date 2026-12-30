<script lang="ts">
	import { resolve } from '$app/paths';
	import RateOutcome from '$lib/components/rates/RateOutcome.svelte';
	import RemoveRate from '$lib/components/rates/RemoveRate.svelte';
	import TypedRate from '$lib/components/rates/TypedRate.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { shownRate } from '$lib/domain/exchangeRate';
	import { rowLeave } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, pageShell, pageTitle, tableHead } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const locale = getLocale();
	const day = (iso: string) => formatShortDate(iso, locale);
	const total = $derived(data.paging.total);
	const countLine = $derived(
		total === 1
			? m.rates_typed_count_one()
			: m.rates_typed_count_other({
					count: `${new Intl.NumberFormat(locale).format(total)}${data.paging.more ? '+' : ''}`
				})
	);
	const filters = $derived(
		data.currencies.length > 1
			? [
					{
						name: 'currency',
						label: m.rates_currency_label(),
						options: [
							{ value: '', label: m.rates_typed_all_currencies() },
							...data.currencies.map((code) => ({ value: code, label: code }))
						]
					}
				]
			: []
	);
	let leaving = $state<string | null>(null);
</script>

<svelte:head>
	<title>{m.rates_typed_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<PageTrail of="/settings/exchange-rates/typed" />
		<h1 class={pageTitle}>{m.rates_typed_title()}</h1>
		<RateOutcome outcome={form} />

		{#if data.currencies.length === 0}
			<EmptyState
				title={m.rates_typed_none()}
				ctaLabel={m.rates_form_heading()}
				ctaHref={resolve('/settings/exchange-rates')}
			/>
		{:else}
			<LongList paging={data.paging} count={countLine} {filters}>
				<ul class="{cardBase} divide-y divide-zinc-100 lg:hidden">
					{#each data.rates as rate (rate.id)}
						<li
							data-row
							out:rowLeave={{ dealtWith: leaving === rate.id }}
							class="flex items-center justify-between gap-3 px-5 py-2"
						>
							<TypedRate {rate} bind:leaving />
						</li>
					{/each}
				</ul>
				<div class="{cardBase} hidden overflow-x-auto lg:block">
					<table class="w-full text-left text-sm">
						<thead class={tableHead}>
							<tr>
								<th class="px-4 py-2.5">{m.rates_date_label()}</th>
								<th class="px-4 py-2.5">{m.rates_currency_label()}</th>
								<th class="px-4 py-2.5 text-right">{m.rates_rate_label()}</th>
								<th class="px-4 py-2.5"><span class="sr-only">{m.rates_remove()}</span></th>
							</tr>
						</thead>
						<tbody>
							{#each data.rates as rate (rate.id)}
								<tr
									data-row
									out:rowLeave={{ dealtWith: leaving === rate.id }}
									class="border-b border-zinc-100 last:border-0"
								>
									<td class="px-4 py-2 whitespace-nowrap text-zinc-600 tabular-nums">
										{day(rate.date)}
									</td>
									<td class="px-4 py-2 font-medium text-zinc-900">{rate.currency}</td>
									<td class="px-4 py-2 text-right text-zinc-900 tabular-nums">
										{shownRate(rate.rate, locale)}
									</td>
									<td class="px-4 py-0.5">
										<div class="flex justify-end"><RemoveRate {rate} bind:leaving /></div>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</LongList>
		{/if}
	</section>
</main>
