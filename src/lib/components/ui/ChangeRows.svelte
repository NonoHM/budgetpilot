<script lang="ts" module>
	import type { RowMenuItem } from './RowMenu.svelte';

	export type Change = { label: string; value: string; action: RowMenuItem };
</script>

<script lang="ts">
	import { pressable } from '$lib/press';
	import { pressNeutral, pressTransition, transitionHover } from '$lib/styles';
	import Icon from './Icon.svelte';

	// The lines of a card that can be changed: the line is the button (owner 2027-01-01). A new action
	// changes a line that is already there, or brings its own, so no list of verbs grows at the foot.
	// What pressing does is read out; the chevron shows it, and the question that opens names it.
	let { rows }: { rows: Change[] } = $props();
</script>

<!-- The inset goes under the words, which stay on the edge of the text around. -->
<ul class="-mx-3">
	{#each rows as { label, value, action } (label)}
		<li>
			<button
				use:pressable
				type="button"
				onclick={action.onSelect}
				title={action.label}
				class="flex min-h-11 w-full items-center gap-4 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset {transitionHover} {pressTransition} {pressNeutral}"
			>
				<span class="text-zinc-600">{label}</span>
				<span class="ml-auto text-right font-medium text-zinc-900 tabular-nums">{value}</span>
				<span class="sr-only">{action.label}</span>
				<Icon
					name="chevron-right"
					class="-mr-1 -ml-2 h-4 w-4 shrink-0 text-zinc-400 rtl:-scale-x-100"
				/>
			</button>
		</li>
	{/each}
</ul>
