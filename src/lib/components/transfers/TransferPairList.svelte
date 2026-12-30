<script lang="ts" module>
	import type { Denomination } from '$lib/domain/money';

	export interface ProposedPair extends Denomination {
		outId: string;
		inId: string;
		fromAccount: string;
		toAccount: string;
		outDate: string;
		inDate: string;
		amountCents: number;
		/** #1455: what arrived, in its own currency; equal to the above in one currency. */
		inAmountCents: number;
		inCurrency: string;
		inExponent: number;
		outLabel: string;
		inLabel: string;
	}
</script>

<script lang="ts">
	import { page } from '$app/state';
	import Button from '$lib/components/Button.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { rowLeave } from '$lib/motion';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { cardBase, tableHead } from '$lib/styles';
	import ImpliedRate from './ImpliedRate.svelte';
	import type { pairLinking } from './pairLinking.svelte';

	/** The proposed transfers, each from the account it left to the one it reached. */
	let {
		pairs,
		linking,
		table = false,
		formatAmount,
		formatDates
	}: {
		pairs: ProposedPair[];
		linking: ReturnType<typeof pairLinking>;
		/** On the page that shows them all: a table from `lg`, and what the bank wrote on each side. */
		table?: boolean;
		formatAmount: (cents: number, denomination: Denomination) => string;
		formatDates: (first: string, last: string) => string;
	} = $props();

	const received = (pair: ProposedPair) => ({
		amountCents: pair.inAmountCents,
		currency: pair.inCurrency,
		exponent: pair.inExponent
	});
	const crosses = (pair: ProposedPair) => pair.inCurrency !== pair.currency;

	// Earliest to latest: the window is symmetric, so money can be dated in before it is dated out
	// (passes 1189-code-1A N21, 1B N17). ISO days compare as strings.
	function dates(pair: ProposedPair): string {
		const [first, last] = [pair.outDate, pair.inDate].sort();
		return formatDates(first, last);
	}
</script>

{#snippet amounts(pair: ProposedPair)}
	{formatAmount(pair.amountCents, pair)}
	{#if crosses(pair)}
		<span class="block font-normal text-zinc-700">
			<span aria-hidden="true">→</span>
			{formatAmount(pair.inAmountCents, received(pair))}
		</span>
	{/if}
{/snippet}

{#snippet link(pair: ProposedPair)}
	<Button
		type="submit"
		{...linking.one(pair)}
		variant="secondary"
		size="field"
		class="shrink-0"
		aria-label={crosses(pair)
			? m.transfer_pairs_link_aria_received({
					amount: formatAmount(pair.amountCents, pair),
					from: pair.fromAccount,
					to: pair.toAccount,
					received: formatAmount(pair.inAmountCents, received(pair))
				})
			: m.transfer_pairs_link_aria({
					amount: formatAmount(pair.amountCents, pair),
					from: pair.fromAccount,
					to: pair.toAccount
				})}
	>
		{m.transfer_pairs_link()}
	</Button>
{/snippet}

<form
	id={linking.form}
	method="POST"
	action={actionHere(page.url, 'linkTransferPairs')}
	use:enhance={linking.submit}
	hidden
></form>

<ul class="flex flex-col gap-2 {table ? 'lg:hidden' : ''}">
	{#each pairs as pair (pair.outId)}
		<li
			data-row
			out:rowLeave={{ dealtWith: linking.sent(pair) }}
			class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-zinc-200 bg-white px-3 py-2.5"
		>
			<!-- Below sm the text takes the whole first line and the amounts with Link the second:
			     three columns in 300 px wrapped the route to three lines (walk 1455, w390). -->
			<div class="min-w-0 flex-1 basis-full sm:basis-0">
				<!-- Wraps rather than truncates: the destination account is the fact being checked,
				     and at 390 an ellipsis cut it off (walk 1189, w390). -->
				<p class="text-sm font-semibold break-words text-zinc-900">
					{m.transfer_pairs_route({ from: pair.fromAccount, to: pair.toAccount })}
				</p>
				{#if table}
					<p class="mt-0.5 text-xs wrap-anywhere text-zinc-600">{pair.outLabel} → {pair.inLabel}</p>
				{/if}
				<p class="mt-0.5 text-[13px] text-zinc-600">{dates(pair)}</p>
				<ImpliedRate sent={pair} received={received(pair)} class="text-[13px] text-zinc-600" />
			</div>
			<span
				class="shrink-0 text-right text-sm font-semibold text-zinc-900 tabular-nums max-sm:mr-auto max-sm:text-left"
			>
				{@render amounts(pair)}
			</span>
			{@render link(pair)}
		</li>
	{/each}
</ul>

{#if table}
	<div class="{cardBase} hidden overflow-x-auto lg:block">
		<table class="w-full text-left text-sm">
			<thead class={tableHead}>
				<tr>
					<th scope="col" class="px-4 py-2.5">{m.imports_table_date()}</th>
					<th scope="col" class="px-4 py-2.5">{m.transfers_from()}</th>
					<th scope="col" class="px-4 py-2.5">{m.transfers_to()}</th>
					<th scope="col" class="px-4 py-2.5 text-right">{m.transactions_table_amount()}</th>
					<th scope="col" class="px-4 py-2.5">
						<span class="sr-only">{m.transfer_pairs_link()}</span>
					</th>
				</tr>
			</thead>
			<tbody>
				{#each pairs as pair (pair.outId)}
					<tr
						data-row
						out:rowLeave={{ dealtWith: linking.sent(pair) }}
						class="border-b border-zinc-100 last:border-0"
					>
						<td class="px-4 py-2 whitespace-nowrap text-zinc-600 tabular-nums">{dates(pair)}</td>
						<td class="min-w-40 px-4 py-2 wrap-anywhere text-zinc-900">
							{pair.fromAccount}
							<span class="block text-xs text-zinc-600">{pair.outLabel}</span>
						</td>
						<td class="min-w-40 px-4 py-2 wrap-anywhere text-zinc-900">
							{pair.toAccount}
							<span class="block text-xs text-zinc-600">{pair.inLabel}</span>
						</td>
						<td
							class="px-4 py-2 text-right font-semibold whitespace-nowrap text-zinc-900 tabular-nums"
						>
							{@render amounts(pair)}
							<ImpliedRate
								sent={pair}
								received={received(pair)}
								class="text-xs font-normal text-zinc-600"
							/>
						</td>
						<td class="w-px px-4 py-2 text-right">{@render link(pair)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}
