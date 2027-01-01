<script lang="ts">
	/**
	 * Under a page's figures: what they did with rows in another currency (#313, #1453). A row
	 * converted at the rate of its date makes the figure approximate, marked « ≈ »; a row with no rate
	 * (or a budget, kept in the base only) is left out and counted, never added at 1:1 (#746).
	 *
	 * Same register as the linked-transfers line on the dashboard (#212): muted, there only when it
	 * explains a figure. One link, to the rates, inside the left-out sentence: a missing rate is the
	 * reader's next step there, and nothing is when every row converted.
	 *
	 * `lead` (#1481): the base's code, set by a page whose figures counted nothing. The notice then
	 * stands IN PLACE of those zeros, at body size, and names the base, since « these totals » would
	 * point at figures no longer drawn.
	 */
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { NOTHING_LEFT_OUT, type LeftOut } from '$lib/domain/leftOut';

	let {
		leftOut,
		converted = NOTHING_LEFT_OUT,
		lead,
		class: extraClass = ''
	}: { leftOut: LeftOut; converted?: LeftOut; lead?: string; class?: string } = $props();

	const leftOutText = $derived.by(() => {
		const { count } = leftOut;
		if (lead !== undefined) {
			// Joined as « EUR and USD »: a comma list before « outside » read as a broken list.
			const currencies = new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(
				leftOut.currencies
			);
			return count === 1
				? m.left_out_currency_lead_one({ currencies, base: lead })
				: m.left_out_currency_lead_many({ count, currencies, base: lead });
		}
		const currencies = leftOut.currencies.join(', ');
		return count === 1
			? m.left_out_currency_notice_one({ currencies })
			: m.left_out_currency_notice_many({ count, currencies });
	});
	const convertedText = $derived.by(() => {
		const currencies = converted.currencies.join(', ');
		return converted.count === 1
			? m.converted_currency_notice_one({ currencies })
			: m.converted_currency_notice_many({ count: converted.count, currencies });
	});
</script>

{#if leftOut.count > 0 || converted.count > 0}
	<div
		class="{lead === undefined ? 'text-xs text-zinc-500' : 'text-sm text-zinc-700'} {extraClass}"
	>
		{#if converted.count > 0}
			<p data-testid="converted-notice">{convertedText}</p>
		{/if}
		{#if leftOut.count > 0}
			<p>
				<span data-testid="left-out-notice">{leftOutText}</span>
				<a
					href={resolve('/settings/exchange-rates')}
					class="py-3 underline underline-offset-2 hover:text-zinc-700"
				>
					{m.rates_link()}
				</a>
			</p>
		{/if}
	</div>
{/if}
