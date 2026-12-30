<script lang="ts">
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';
	import type { ShownReceipt } from './ReceiptFace.svelte';

	/** The photo of a receipt, whole, enlarged by a press. */
	let {
		receipt,
		heightClass = 'max-h-[65vh]'
	}: {
		receipt: ShownReceipt;
		/** A `max-h-*` class, what the photo is given of the window. */
		heightClass?: string;
	} = $props();

	/** The class that enlarges it, or none when it is shown whole. */
	let zoom = $state('');

	/** To the full width, which is what makes a long receipt readable; past it when already there. */
	function toggleZoom(event: MouseEvent & { currentTarget: HTMLElement }) {
		const image = event.currentTarget.firstElementChild!;
		const fills = image.clientWidth > event.currentTarget.clientWidth * 0.9;
		zoom = zoom ? '' : fills ? 'w-[200%]' : 'w-full';
	}
</script>

<div class="{heightClass} overflow-auto rounded-lg" data-testid="receipt-frame">
	<button
		type="button"
		class="block w-full rounded-lg focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none focus-visible:ring-inset {zoom
			? 'cursor-zoom-out'
			: 'cursor-zoom-in'}"
		aria-label={zoom ? m.receipts_zoom_out() : m.receipts_zoom_in()}
		onclick={toggleZoom}
	>
		<img
			src={resolve('/receipts/[id]', { id: receipt.id })}
			alt={receipt.fileName}
			class="mx-auto block rounded-lg border border-zinc-200 {zoom
				? `max-w-none ${zoom}`
				: `${heightClass} max-w-full`}"
		/>
	</button>
</div>
