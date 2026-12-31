<script lang="ts">
	import Button from '$lib/components/Button.svelte';
	import { pairLinking } from '$lib/components/transfers/pairLinking.svelte';
	import TransferPairBanner from '$lib/components/transfers/TransferPairBanner.svelte';
	import TransferPairList from '$lib/components/transfers/TransferPairList.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import { WORTH_SEARCHING } from '$lib/domain/paging';
	import type { Denomination } from '$lib/domain/money';
	import { formatCents } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { pageShell, pageTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	/** Every proposed transfer (#1913): Transactions shows the three newest and leads here. */
	let { data, form }: PageProps = $props();

	const locale = getLocale();
	const number = new Intl.NumberFormat(locale);
	/** A transaction's day is stored at midnight UTC. */
	const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });

	const linking = pairLinking();
</script>

<svelte:head>
	<title>{m.transfers_page_title()}</title>
</svelte:head>

{#snippet leftOut()}
	{#if data.ambiguousCount > 0}
		<p class="text-sm text-zinc-600">
			{data.ambiguousCount === 1
				? m.transfer_pairs_ambiguous_one()
				: m.transfer_pairs_ambiguous_many({ count: number.format(data.ambiguousCount) })}
		</p>
	{/if}
{/snippet}

{#snippet linkShown()}
	{#if data.pairs.length > 1}
		<Button type="submit" {...linking.all(data.pairs)} size="field">
			{(data.total > data.pairs.length ? m.transfers_link_shown : m.transfer_pairs_link_all)({
				count: data.pairs.length
			})}
		</Button>
	{/if}
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-5xl space-y-4">
		<PageTrail of="/transactions/transfers" />
		<div class="flex items-center gap-1">
			<h1 class={pageTitle}>{m.transfers_title()}</h1>
			<InfoTip text={m.transfer_pairs_info()} />
		</div>
		{#if form}
			<!-- In view from the last of fifty rows too, for as long as it holds the way back. -->
			<div class="sticky top-2 z-10"><TransferPairBanner {form} /></div>
		{/if}

		{#if data.total === 0}
			<EmptyState title={m.transfers_none()}>
				{#snippet icon()}<Icon name="transactions" class="h-5 w-5 text-zinc-500" />{/snippet}
			</EmptyState>
			{@render leftOut()}
		{:else}
			<LongList
				paging={data.paging}
				count={m.transfers_count({ count: number.format(data.total) })}
			>
				{#snippet actions()}{@render linkShown()}{/snippet}
				{@render leftOut()}
				<TransferPairList
					table
					pairs={data.pairs}
					{linking}
					formatAmount={(cents: number, denomination: Denomination) =>
						formatCents(cents, locale, denomination)}
					formatDates={(first, last) => day.formatRange(new Date(first), new Date(last))}
				/>
				<!-- Again under the last card, where a phone is eight screens below the first one. -->
				{#if data.pairs.length > WORTH_SEARCHING}
					<div class="flex justify-end lg:hidden">{@render linkShown()}</div>
				{/if}
			</LongList>
		{/if}
	</section>
</main>
