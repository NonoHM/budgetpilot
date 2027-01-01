<script module lang="ts">
	export interface ChartMark {
		key: string;
		/** Where the mark stands on the chart, from 0 to 1. */
		at: number;
		/** Everything the card says, for a screen reader. */
		label: string;
		/** Its height on the drawing, in percent: the card then stands on the mark, not under it all. */
		top?: number;
	}
</script>

<script lang="ts" generics="Mark extends ChartMark">
	import type { Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import { MOTION, easeOut, motionDuration } from '$lib/motion';
	import ChartCard from './ChartCard.svelte';
	import { ChartReading } from './chartReading.svelte';

	/**
	 * Reads a drawing one mark at a time, in a card under it, which hides neither the
	 * drawing nor the figures above; a curve with room around it gives each mark a `top` instead. The mark read is the nearest to the mouse, or to a
	 * finger that taps or drags, so a mark a few pixels wide needs no aim. For the keyboard the chart
	 * is one tab stop: the arrows, Home and End move, Escape closes without moving the focus.
	 */
	let {
		label,
		marks,
		drawing,
		axis,
		card
	}: {
		/** What the marks are, for a screen reader. */
		label: string;
		/** From left to right. */
		marks: Mark[];
		/** Decorative: `marks` say it all. Receives the mark being read, to set it apart. */
		drawing: Snippet<[Mark | null]>;
		/** What is written under the drawing, decorative too. */
		axis?: Snippet;
		card: Snippet<[Mark]>;
	} = $props();

	let root = $state<HTMLElement>();
	let width = $state(0);
	const reading = new ChartReading(
		() => marks,
		() => root
	);
	const read = $derived(reading.read);

	function readNearest(event: PointerEvent & { currentTarget: HTMLElement }): void {
		const box = event.currentTarget.getBoundingClientRect();
		const at = (event.clientX - box.left) / box.width;
		const distance = (mark: Mark) => Math.abs(mark.at - at);
		reading.point(
			marks.reduce<Mark | null>(
				(nearest, mark) => (nearest && distance(nearest) <= distance(mark) ? nearest : mark),
				null
			)?.key ?? null
		);
	}
</script>

<svelte:window onkeydowncapture={reading.escape} onpointerdown={reading.pressElsewhere} />

<div
	bind:this={root}
	bind:clientWidth={width}
	role="group"
	aria-label={label}
	class="relative"
	onpointerleave={reading.leave}
>
	<!-- `touch-pan-y`: a vertical move still scrolls the page, and cancels the reading. -->
	<div
		role="presentation"
		class="touch-pan-y"
		onpointermove={readNearest}
		onpointerdown={readNearest}
		onpointercancel={() => reading.point(null)}
	>
		<div class="relative">
			<div aria-hidden="true">{@render drawing(read)}</div>
			{#each marks as mark, index (mark.key)}
				<button
					{...reading.button(mark, index)}
					style:left="{mark.at * 100}%"
					class="pointer-events-none absolute -inset-y-1 w-5 -translate-x-1/2 rounded-md focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
				></button>
			{/each}
		</div>
		{#if axis}<div aria-hidden="true">{@render axis()}</div>{/if}
	</div>
	{#if read}
		<div
			aria-hidden="true"
			in:fade={{ duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}
		>
			<ChartCard
				at={read.at * width}
				room={width}
				top="{read.top ?? 100}%"
				side={read.top !== undefined && read.top > 25 ? 'above' : 'below'}
				hoverable={read.top === undefined}
			>
				{@render card(read)}
			</ChartCard>
		</div>
	{/if}
</div>
