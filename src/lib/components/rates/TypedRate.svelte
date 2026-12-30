<script lang="ts">
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { shownRate } from '$lib/domain/exchangeRate';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import RemoveRate from './RemoveRate.svelte';

	/** What the row of a typed rate says, with its « Remove ». The `<li>` stays the list's own. */
	let {
		rate,
		leaving = $bindable(null)
	}: {
		rate: { id: string; currency: string; date: string; rate: string };
		leaving?: string | null;
	} = $props();
	const locale = getLocale();
</script>

<div class="min-w-0 tabular-nums">
	<p class="text-sm font-medium text-zinc-900">
		1 EUR = {shownRate(rate.rate, locale)}
		{rate.currency}
	</p>
	<p class="mt-0.5 text-xs text-zinc-500">
		{m.rates_from({ date: formatShortDate(rate.date, locale) })}
	</p>
</div>
<RemoveRate {rate} bind:leaving />
