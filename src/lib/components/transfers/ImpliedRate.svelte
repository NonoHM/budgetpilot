<script lang="ts">
	import { impliedRate } from '$lib/domain/transferPair';
	import { getLocale } from '$lib/paraglide/runtime';
	import * as m from '$lib/paraglide/messages';

	type Side = { amountCents: number; currency: string; exponent: number };

	// #1455: the rate two legs in two currencies imply, from what left to what arrived. Display
	// only; nothing stores or sums it. One currency draws nothing. Significant digits, not decimals:
	// 1 VND is about 0.000038 EUR, which four decimals would round to 0.
	let {
		sent,
		received,
		class: className = ''
	}: { sent: Side; received: Side; class?: string } = $props();

	const rate = $derived(
		new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 4 }).format(
			impliedRate(sent, received)
		)
	);
</script>

{#if sent.currency !== received.currency && sent.amountCents !== 0}
	<p class={className} data-testid="transfer-pair-rate">
		{m.transfer_pairs_rate({ from: sent.currency, rate, to: received.currency })}
	</p>
{/if}
