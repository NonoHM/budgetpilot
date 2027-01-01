<script lang="ts">
	import { widthClass } from '$lib/domain/widthClass';

	/**
	 * One amount cut in two, such as a loan payment between principal and interest: the kept part in
	 * ink, the part that costs in rose. `of` is the amount a full width stands for, so several bars
	 * under each other compare. The bar moves to its new widths when the amounts change.
	 */
	let {
		kept,
		cost,
		of = kept + cost,
		label,
		thick = false,
		class: className = ''
	}: {
		kept: number;
		cost: number;
		of?: number;
		/** What it says, in words. Leave it out when both amounts are written beside the bar. */
		label?: string;
		thick?: boolean;
		class?: string;
	} = $props();

	const whole = $derived(kept + cost);
	const percent = (part: number, total: number) => (total > 0 ? (part / total) * 100 : 0);
	// A cost too small to round to 1 % still shows: it is what the bar is there to tell.
	const costPercent = $derived(cost > 0 ? Math.max(1, percent(cost, whole)) : 0);
</script>

<div class={className} role={label ? 'img' : undefined} aria-label={label}>
	<div
		data-split
		aria-hidden={label ? undefined : 'true'}
		class="flex gap-0.5 overflow-hidden rounded-full transition-[width] duration-500 {thick
			? 'h-2.5'
			: 'h-2'} {widthClass(percent(whole, of))}"
	>
		<div class="min-w-0 flex-1 bg-zinc-800"></div>
		{#if cost > 0}
			<div
				class="shrink-0 bg-rose-400 transition-[width] duration-500 {widthClass(costPercent)}"
			></div>
		{/if}
	</div>
</div>
