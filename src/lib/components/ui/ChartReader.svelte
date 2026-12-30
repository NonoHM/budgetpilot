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
	let pointed = $state<string | null>(null);
	let focused = $state<string | null>(null);
	let lastFocused = $state<string | null>(null);

	const find = (key: string | null) => marks.find((mark) => mark.key === key);
	const read = $derived(find(pointed) ?? find(focused) ?? null);
	const tabStop = $derived(find(lastFocused) ?? marks[0]);

	// A mark the chart no longer has is let go, or it would open again by itself on coming back.
	$effect(() => {
		if (pointed !== null && !find(pointed)) pointed = null;
		if (focused !== null && !find(focused)) focused = null;
	});

	function readNearest(event: PointerEvent & { currentTarget: HTMLElement }): void {
		const box = event.currentTarget.getBoundingClientRect();
		const at = (event.clientX - box.left) / box.width;
		const distance = (mark: Mark) => Math.abs(mark.at - at);
		pointed =
			marks.reduce<Mark | null>(
				(nearest, mark) => (nearest && distance(nearest) <= distance(mark) ? nearest : mark),
				null
			)?.key ?? null;
	}

	function readFocused(key: string): void {
		pointed = null;
		focused = lastFocused = key;
	}

	function close(): void {
		pointed = focused = null;
	}

	function move(event: KeyboardEvent, index: number): void {
		// Alt or Cmd with an arrow is the browser's Back.
		if (event.altKey || event.metaKey || event.ctrlKey) return;
		const target = {
			ArrowLeft: index - 1,
			ArrowRight: index + 1,
			Home: 0,
			End: marks.length - 1
		}[event.key];
		if (target === undefined) return;
		event.preventDefault();
		root?.querySelectorAll<HTMLElement>('[data-mark]')[target]?.focus();
	}
</script>

<svelte:window
	onkeydown={read ? (event) => event.key === 'Escape' && close() : undefined}
	onpointerdown={read
		? (event) => {
				if (!root?.contains(event.target as Node)) pointed = null;
			}
		: undefined}
/>

<!-- A finger or a pen lifted also « leaves »: what it touched stays, until a tap elsewhere. -->
<div
	bind:this={root}
	bind:clientWidth={width}
	role="group"
	aria-label={label}
	class="relative"
	onpointerleave={(event) => {
		if (event.pointerType === 'mouse') pointed = null;
	}}
>
	<!-- `touch-pan-y`: a vertical move still scrolls the page, and cancels the reading. -->
	<div
		role="presentation"
		class="touch-pan-y"
		onpointermove={readNearest}
		onpointerdown={readNearest}
		onpointercancel={() => (pointed = null)}
	>
		<div class="relative">
			<div aria-hidden="true">{@render drawing(read)}</div>
			{#each marks as mark, index (mark.key)}
				<button
					type="button"
					data-mark
					aria-label={mark.label}
					tabindex={mark.key === tabStop?.key ? 0 : -1}
					style:left="{mark.at * 100}%"
					class="pointer-events-none absolute -inset-y-1 w-5 -translate-x-1/2 rounded-md focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
					onfocus={() => readFocused(mark.key)}
					onblur={() => (focused = null)}
					onclick={() => readFocused(mark.key)}
					onkeydown={(event) => move(event, index)}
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
