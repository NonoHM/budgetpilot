<script lang="ts">
	import { pressable } from '$lib/press';
	import { pressDanger, pressNeutral, pressTransition, transitionHover } from '$lib/styles';
	import Icon from './Icon.svelte';
	import type { RowMenuItem } from './RowMenu.svelte';

	// What can be done with the thing a dialog shows, at its foot: one action a line, its icon then its
	// words, so that three of them read as one list (#438). Takes the items of that row's own menu.
	let { items }: { items: RowMenuItem[] } = $props();
</script>

<!-- The inset goes under the icon and the words, which stay on the edge of the text above. -->
<ul class="-mx-3">
	{#each items as { label, icon, danger, onSelect } (label)}
		<li>
			<button
				use:pressable
				type="button"
				onclick={onSelect}
				class="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset {transitionHover} {pressTransition} {danger
					? `text-rose-700 hover:bg-rose-50 focus-visible:ring-rose-500 ${pressDanger}`
					: `text-zinc-900 hover:bg-zinc-50 focus-visible:ring-zinc-400 ${pressNeutral}`}"
			>
				{#if icon}
					<Icon name={icon} class="h-5 w-5 shrink-0 {danger ? '' : 'text-zinc-500'}" />
				{/if}
				{label}
			</button>
		</li>
	{/each}
</ul>
