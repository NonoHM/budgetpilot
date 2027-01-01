<script module lang="ts">
	// Module-level counter (not per-instance): guarantees stable, collision-free
	// ids across every Tooltip rendered on a page, without pulling in a UUID
	// dependency for something this small.
	let idCounter = 0;

	// Exported so the spec asserts the real boundary rather than a copy of it: a
	// hardcoded 400 in the test would keep passing if this value changed.
	export const HOVER_INTENT_DELAY_MS = 400;

	// A sentence's bubble: its width (w-60), the margin it keeps from the screen's edge, and the
	// room above the trigger under which it opens below instead.
	const SENTENCE = { width: 240, edge: 8, room: 140 };
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import { MOTION, easeIn, easeOut, motionDuration } from '$lib/motion';

	// Generic hover/focus tooltip. Distinct from NetWorthChart's own tap/hover
	// value card (kept as-is on purpose, see architecture note) — this
	// component is for short static text labels attached to a single trigger
	// element (icon, truncated cell, chart segment, ...).
	let {
		label,
		shortcut,
		wrapperClass = 'relative inline-flex',
		side = 'top',
		disabled = false,
		sentence = false,
		children
	}: {
		label: string;
		/** The keys as the reader's keyboard names them. The trigger announces them itself, through
		 *  `aria-keyshortcuts`. */
		shortcut?: string;
		wrapperClass?: string;
		/** `right`, `below` and a `sentence` are `fixed` by the trigger, so a clipping ancestor cannot
		 *  cut them. */
		side?: 'top' | 'right' | 'below';
		/** The trigger already shows its label: no bubble. */
		disabled?: boolean;
		/** A sentence rather than a short label: it wraps, stays inside the screen, and a press opens
		 *  it, which is the only gesture a finger has. */
		sentence?: boolean;
		children: Snippet;
	} = $props();

	let visible = $state(false);
	let wrapper = $state<HTMLElement>();
	let box = $state.raw<DOMRect>();
	const at = $derived.by(
		(): { left?: number; right?: number; top?: number; bottom?: number } | undefined => {
			if (!box) return undefined;
			if (side === 'right') return { left: box.right + 16, top: box.top + box.height / 2 };
			if (side === 'below') {
				// Towards the middle of the screen: from a trigger at the right edge it would leave it.
				const { clientWidth } = document.documentElement;
				const top = box.bottom + 4;
				return box.left > clientWidth / 2
					? { right: clientWidth - box.right, top }
					: { left: box.left, top };
			}
			if (!sentence) return undefined;
			const last = document.documentElement.clientWidth - SENTENCE.width - SENTENCE.edge;
			const left = Math.max(SENTENCE.edge, Math.min(box.left, last));
			return box.top < SENTENCE.room
				? { left, top: box.bottom + 6 }
				: { left, bottom: window.innerHeight - box.top + 6 };
		}
	);
	let openTimer: ReturnType<typeof setTimeout> | undefined;

	// Module-level counter deliberately persists across instances; the incremented value is
	// read by the NEXT Tooltip instance.
	// eslint-disable-next-line no-useless-assignment
	const tooltipId = `tooltip-${idCounter++}`;

	function place(): void {
		box = wrapper?.getBoundingClientRect();
	}

	function open(): void {
		if (disabled) return;
		place();
		visible = true;
	}

	function scheduleOpen(): void {
		clearTimeout(openTimer);
		// Beside an icon the bubble is its name: reading down a column cannot wait at each one.
		if (side === 'right') open();
		else openTimer = setTimeout(open, HOVER_INTENT_DELAY_MS);
	}

	function close(): void {
		clearTimeout(openTimer);
		visible = false;
	}

	/** Not for a focus moved here after a tap or a click: nothing points at this trigger. */
	function focus({ target }: FocusEvent): void {
		if (sentence || (target as Element).matches(':focus-visible')) open();
	}

	function press(): void {
		clearTimeout(openTimer);
		if (sentence) open();
		else close();
	}

	function pressElsewhere(event: PointerEvent): void {
		if (!wrapper?.contains(event.target as Node)) close();
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		// An explanation was opened on purpose: Escape closes it alone, not the window under it too.
		if (sentence) event.stopPropagation();
		close();
	}
</script>

<!-- A fixed bubble does not follow its trigger by itself. Focusing a link scrolls it into view, so
     closing here would hide the name from the keyboard. -->
<svelte:window
	onscrollcapture={visible ? place : undefined}
	onkeydowncapture={visible ? handleKeydown : undefined}
	onpointerdown={visible ? pressElsewhere : undefined}
/>

<span
	bind:this={wrapper}
	role="presentation"
	class={wrapperClass}
	onmouseenter={scheduleOpen}
	onmouseleave={close}
	onfocusin={focus}
	onfocusout={close}
	onclick={press}
>
	<!-- Mirrors the outer span's layout transparency: when wrapperClass makes the
		 outer span 'contents' (so the real child, not this wrapper, becomes the
		 flex/grid item — e.g. reports' percentage-width stacked bar segments), this
		 inner span must be 'contents' too, otherwise IT becomes the promoted item
		 instead and shrink-wraps its content, breaking the child's own width. -->
	<span aria-describedby={tooltipId} class={wrapperClass === 'contents' ? 'contents' : undefined}>
		{@render children()}
	</span>
	{#if visible && !disabled}
		<span
			id={tooltipId}
			role="tooltip"
			style:left={at?.left === undefined ? undefined : `${at.left}px`}
			style:right={at?.right === undefined ? undefined : `${at.right}px`}
			style:top={at?.top === undefined ? undefined : `${at.top}px`}
			style:bottom={at?.bottom === undefined ? undefined : `${at.bottom}px`}
			class="pointer-events-none z-20 {side === 'right'
				? 'fixed -translate-y-1/2 whitespace-nowrap'
				: side === 'below'
					? 'fixed whitespace-nowrap'
					: sentence
						? 'fixed w-60 text-left font-normal whitespace-normal'
						: 'absolute bottom-full left-1/2 mb-1.5 -translate-x-1/2 whitespace-nowrap'} rounded-lg bg-inverse px-2.5 py-1.5 text-[12px] text-on-inverse"
			in:fade={{ duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}
			out:fade={{ duration: motionDuration(MOTION.popoverOutMs), easing: easeIn }}
		>
			{label}
			{#if shortcut}
				<kbd aria-hidden="true" class="ml-1.5 font-sans text-on-inverse/70">
					{shortcut}
				</kbd>
			{/if}
		</span>
	{/if}
</span>
