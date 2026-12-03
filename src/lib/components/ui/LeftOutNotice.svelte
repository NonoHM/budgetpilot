<script lang="ts">
	/**
	 * One line under a page's figures: how many rows they left out because they are in another
	 * currency (#313, ruling #746 R3). A total adds the member's totals currency only, never two
	 * currencies at 1:1, and this is the half of that rule the reader sees.
	 *
	 * Same register as the linked-transfers line on the dashboard (#212): muted, one line, there
	 * only when it explains a figure. Nothing to act on yet, so no link and no button; conversion
	 * (#1453) turns most of these rows into converted figures.
	 */
	import * as m from '$lib/paraglide/messages';
	import type { LeftOut } from '$lib/domain/leftOut';

	let { leftOut, class: extraClass = '' }: { leftOut: LeftOut; class?: string } = $props();

	const text = $derived.by(() => {
		const currencies = leftOut.currencies.join(', ');
		return leftOut.count === 1
			? m.left_out_currency_notice_one({ currencies })
			: m.left_out_currency_notice_many({ count: leftOut.count, currencies });
	});
</script>

{#if leftOut.count > 0}
	<p class="text-xs text-zinc-500 {extraClass}" data-testid="left-out-notice">{text}</p>
{/if}
