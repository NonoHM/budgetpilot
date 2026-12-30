<script lang="ts">
	import { resolve } from '$app/paths';
	import Button from '$lib/components/Button.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import type { Denomination } from '$lib/domain/money';
	import * as m from '$lib/paraglide/messages';
	import {
		cardBase,
		pressSurface,
		pressTransition,
		sectionTitle,
		transitionHover
	} from '$lib/styles';
	import { pairLinking } from './pairLinking.svelte';
	import TransferPairList, { type ProposedPair } from './TransferPairList.svelte';

	// #1189: the newest proposals the server computed, above the transactions; the others have their
	// own page (#1913).
	let {
		pairs,
		total = pairs.length,
		ambiguousCount,
		waiting = false,
		formatAmount,
		formatDate
	}: {
		pairs: ProposedPair[];
		/** Every pair proposed, when the server sent only the first ones (#1900). */
		total?: number;
		ambiguousCount: number;
		/** Fresher proposals are on their way: nothing is linked from these (#1917). */
		waiting?: boolean;
		formatAmount: (cents: number, denomination: Denomination) => string;
		formatDate: (iso: string) => string;
	} = $props();

	const linking = pairLinking(() => waiting);
</script>

{#if pairs.length > 0}
	<section
		aria-labelledby="transfer-pairs-title"
		class="{cardBase} flex flex-col gap-4 !bg-zinc-50 p-5"
		data-testid="transfer-pairs-band"
	>
		<div class="flex items-start gap-3.5">
			<span
				aria-hidden="true"
				class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-inverse text-on-inverse"
			>
				<Icon name="transactions" class="h-5 w-5" />
			</span>
			<div class="min-w-0 flex-1">
				<h2 id="transfer-pairs-title" class="{sectionTitle} text-zinc-900">
					{total === 1
						? m.transfer_pairs_title_one()
						: m.transfer_pairs_title_many({ count: total })}
				</h2>
				<p class="mt-0.5 text-[13px] leading-snug text-zinc-600">
					{m.transfer_pairs_subtitle()}
				</p>
			</div>
			<span class="-m-1.5 shrink-0"><InfoTip text={m.transfer_pairs_info()} /></span>
		</div>

		<TransferPairList
			{pairs}
			{linking}
			{formatAmount}
			formatDates={(first, last) =>
				first === last ? formatDate(first) : `${formatDate(first)} – ${formatDate(last)}`}
		/>

		{#if total > pairs.length}
			<a
				href={resolve('/transactions/transfers')}
				class="flex min-h-11 w-full items-center justify-center gap-1 rounded-xl text-sm font-semibold text-zinc-700 hover:bg-zinc-100 {transitionHover} {pressTransition} {pressSurface} focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
			>
				{m.dashboard_todo_see_all()}
				<Icon name="chevron-right" class="h-4 w-4" />
			</a>
		{/if}

		{#if ambiguousCount > 0}
			<p class="text-[13px] leading-snug text-zinc-600">
				{ambiguousCount === 1
					? m.transfer_pairs_ambiguous_one()
					: m.transfer_pairs_ambiguous_many({ count: ambiguousCount })}
			</p>
		{/if}

		<!-- Only when all of them are here: one press never links a pair that is not on screen. -->
		{#if pairs.length > 1 && total === pairs.length}
			<Button
				type="submit"
				{...linking.all(pairs)}
				size="field"
				class="w-full lg:w-auto lg:self-start"
			>
				{m.transfer_pairs_link_all({ count: pairs.length })}
			</Button>
		{/if}
	</section>
{/if}
