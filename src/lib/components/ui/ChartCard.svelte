<script lang="ts">
	import type { Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import { keepInside } from '$lib/domain/textFit';
	import { MOTION, easeOut, motionDuration } from '$lib/motion';

	/**
	 * The card that says what one mark of a chart holds, placed on its mark and never past the
	 * chart's edges. The parent is `relative` and as wide as `room`. For hover, touch and keyboard
	 * over a new chart, use `ChartReader`, which draws this card itself.
	 */
	let {
		at,
		room,
		align = 'center',
		top = '0%',
		side = 'over',
		hoverable = false,
		children
	}: {
		/** Where the mark stands, and how wide the chart is, in px. */
		at: number;
		room: number;
		/** Which part of the card stands on the mark. */
		align?: 'start' | 'center' | 'end';
		/** The mark's height on the chart. */
		top?: string;
		/** Clear of `top`, above or below it, or from it downwards. */
		side?: 'above' | 'below' | 'over';
		/** The pointer can travel onto the card, gap included. */
		hoverable?: boolean;
		children: Snippet;
	} = $props();

	let width = $state(0);
	const shift = $derived({ start: 0, center: width / 2, end: width }[align]);
	const LIFT = { above: 'calc(-100% - 10px)', below: '10px', over: '0px' };
</script>

<div
	data-chart-card
	bind:offsetWidth={width}
	style:left="{keepInside(at - shift, width, room)}px"
	style:top
	style:transform="translateY({LIFT[side]})"
	in:fade={{ duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}
	class="absolute z-10 max-w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs whitespace-nowrap shadow-sm {hoverable
		? 'after:absolute after:inset-x-0 after:top-full after:h-3'
		: 'pointer-events-none'}"
>
	{@render children()}
</div>
