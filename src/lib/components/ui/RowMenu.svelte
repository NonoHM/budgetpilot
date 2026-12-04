<script lang="ts" module>
	export type RowMenuItem = { label: string; onSelect: () => void; danger?: boolean };
</script>

<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import Menu from '$lib/components/ui/DropdownMenu.svelte';
	import { menuItem } from '$lib/styles';

	// A row's actions behind one « ⋮ » (#1295), the same on a card at 390 and a table row at 1280.
	let {
		label,
		items
	}: {
		/** Unique per row: « Actions for {name} ». */
		label: string;
		items: RowMenuItem[];
	} = $props();
</script>

<Menu
	triggerAriaLabel={label}
	triggerClass="inline-flex h-11 w-11 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
	contentClass="w-44"
>
	{#snippet trigger()}
		<svg width="4" height="16" viewBox="0 0 4 16" fill="none" aria-hidden="true">
			<circle cx="2" cy="2" r="1.6" fill="currentColor" />
			<circle cx="2" cy="8" r="1.6" fill="currentColor" />
			<circle cx="2" cy="14" r="1.6" fill="currentColor" />
		</svg>
	{/snippet}
	<div class="py-1.5">
		{#each items as item (item.label)}
			<DropdownMenu.Item
				class="{menuItem} {item.danger ? 'text-rose-600' : 'text-zinc-700'}"
				onSelect={item.onSelect}
			>
				{item.label}
			</DropdownMenu.Item>
		{/each}
	</div>
</Menu>
