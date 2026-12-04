<script lang="ts">
	import { impliedRate } from '$lib/domain/transferPair';
	import { getLocale } from '$lib/paraglide/runtime';
	import * as m from '$lib/paraglide/messages';

	type Side = { amountCents: number; currency: string; exponent: number };

	// #1455: the rate two legs in two currencies imply, from what left to what arrived. Display
	// only; nothing stores or sums it. One currency draws nothing.
	let {
		sent,
		received,
		class: className = ''
	}: { sent: Side; received: Side; class?: string } = $props();

	// Four significant digits below 1, so 1 VND reads 0.000038 EUR rather than 0; four decimals
	// above, so 1 EUR reads 26,543.21 VND rather than 26,540 (passes 1455-code F1, 1455-fix-1 F2).
	const rate = $derived.by(() => {
		const value = impliedRate(sent, received);
		const digits = value < 1 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 4 };
		return new Intl.NumberFormat(getLocale(), digits).format(value);
	});
</script>

{#if sent.currency !== received.currency && sent.amountCents !== 0}
	<p class={className} data-testid="transfer-pair-rate">
		{m.transfer_pairs_rate({ from: sent.currency, rate, to: received.currency })}
	</p>
{/if}
