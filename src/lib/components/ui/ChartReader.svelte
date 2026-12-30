<script module lang="ts">
	export interface ChartMark {
		key: string;
		/** Where the mark stands on the chart, from 0 to 1. */
		at: number;
		/** Everything the card says, for a screen reader. */
		label: string;
	}
</script>

<script lang="ts" generics="Mark extends ChartMark">
	import type { Snippet } from 'svelte';
	import ChartCard from './ChartCard.svelte';

	/**
	 * Reads a drawing one mark at a time, in a card above it: the mark nearest to the mouse, or to a
	 * finger that taps or drags, so a mark a few pixels wide needs no aim. For the keyboard the chart
	 * is one tab stop: the arrows, Home and End move, Escape closes without moving the focus.
	 */
	let {
		label,
		marks,
		drawing,
		card
	}: {
		/** What the marks are, for a screen reader. */
		label: string;
		/** From left to right. */
		marks: Mark[];
		/** Decorative: `marks` say it all. Receives the mark being read, to set it apart. */
		drawing: Snippet<[Mark | null]>;
		card: Snippet<[Mark]>;
	} = $props();

	let root = $state<HTMLElement>();
	let width = $state(0);
	// Keys, not positions: a mark the chart no longer has is simply not found.
	let pointed = $state<string | null>(null);
	let focused = $state<string | null>(null);
	let lastFocused = $state<string | null>(null);

	const find = (key: string | null) => marks.find((mark) => mark.key === key);
	const read = $derived(find(pointed) ?? find(focused) ?? null);
	const tabStop = $derived(find(lastFocused) ?? marks[0]);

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

<!-- A finger lifted also « leaves »: what it touched stays, until a tap elsewhere. -->
<div
	bind:this={root}
	bind:clientWidth={width}
	role="group"
	aria-label={label}
	class="relative"
	onpointerleave={(event) => {
		if (event.pointerType !== 'touch') pointed = null;
	}}
>
	<!-- `touch-pan-y`: a vertical move still scrolls the page, and cancels the reading. -->
	<div
		aria-hidden="true"
		class="touch-pan-y"
		onpointermove={readNearest}
		onpointerdown={readNearest}
		onpointercancel={() => (pointed = null)}
	>
		{@render drawing(read)}
	</div>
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
	{#if read}
		<ChartCard at={read.at * width} room={width} side="above" hoverable>
			<div aria-hidden="true">{@render card(read)}</div>
		</ChartCard>
	{/if}
</div>
