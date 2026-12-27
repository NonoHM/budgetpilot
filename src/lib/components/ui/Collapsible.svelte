<script lang="ts">
	import type { Snippet } from 'svelte';
	import { transitionHover } from '$lib/styles';
	import Icon from './Icon.svelte';

	// A heading that folds what it names. The caller owns the state, so it can be remembered. The
	// chevron turns, the content does not slide: it is pressed often and must answer at once.
	let {
		label,
		open,
		ontoggle,
		children,
		folded,
		class: extraClass = ''
	}: {
		label: string;
		open: boolean;
		ontoggle: () => void;
		children: Snippet;
		/** What stays when closed, such as the current choice. Nothing by default. */
		folded?: Snippet;
		class?: string;
	} = $props();

	const id = $props.id();
</script>

<button
	id="{id}-heading"
	type="button"
	aria-expanded={open}
	aria-controls="{id}-content"
	class="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-muted hover:bg-zinc-50 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none {transitionHover} {extraClass}"
	onclick={ontoggle}
>
	<span class="truncate">{label}</span>
	<Icon
		name="chevron-right"
		class="h-4 w-4 shrink-0 transition-[rotate] duration-150 motion-reduce:transition-none {open
			? 'rotate-90'
			: ''}"
	/>
</button>
<div id="{id}-content" role="group" aria-labelledby="{id}-heading">
	{#if open}
		{@render children()}
	{:else}
		{@render folded?.()}
	{/if}
</div>
