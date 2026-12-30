<script lang="ts" module>
	/** Its width: what it is beside makes room for it, and is never under it. */
	export const SIDE_PANEL_PX = 288;
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { fly } from 'svelte/transition';
	import { easeIn, easeOut, MOTION, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';
	import Tooltip from './Tooltip.svelte';

	/**
	 * The navigation column's counterpart on the right: tools the member opens and closes beside a page
	 * that stays usable. Not a dialog. For a phone, a `BottomSheet` or a screen of its own does this job.
	 */
	let {
		title,
		highlighted = false,
		element = $bindable(),
		onclose,
		children
	}: {
		title: string;
		/** Something is held over it that it would take. */
		highlighted?: boolean;
		element?: HTMLElement;
		onclose: () => void;
		children: Snippet;
	} = $props();
</script>

<svelte:window
	onkeydown={(event) => {
		if (event.key === 'Escape' && !event.defaultPrevented) onclose();
	}}
/>

<aside
	bind:this={element}
	aria-label={title}
	style:width="{SIDE_PANEL_PX}px"
	class="fixed inset-y-0 right-0 z-30 flex flex-col border-l border-border transition-colors duration-150 motion-reduce:transition-none {highlighted
		? 'bg-zinc-100'
		: 'bg-surface'}"
	in:fly={{
		x: SIDE_PANEL_PX,
		opacity: 1,
		duration: motionDuration(MOTION.overlayInMs),
		easing: easeOut
	}}
	out:fly={{
		x: SIDE_PANEL_PX,
		opacity: 1,
		duration: motionDuration(MOTION.overlayOutMs),
		easing: easeIn
	}}
>
	<div class="flex h-20 shrink-0 items-center justify-between gap-2 pr-3 pl-5">
		<h2
			tabindex="-1"
			class="text-base font-semibold text-ink outline-none"
			{@attach (node) => node.focus({ preventScroll: true })}
		>
			{title}
		</h2>
		<Tooltip label={m.common_close()} side="below">
			<IconButton label={m.common_close()} onclick={onclose}>
				<Icon name="side-panel-close" class="h-5 w-5" />
			</IconButton>
		</Tooltip>
	</div>
	<div class="flex-1 overflow-y-auto px-3 pb-6">{@render children()}</div>
</aside>
