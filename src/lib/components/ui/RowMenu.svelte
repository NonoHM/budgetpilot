<script lang="ts" module>
	import type { IconName } from './Icon.svelte';

	/** `icon`: on every item of a menu, or on none. */
	export type RowMenuItem = {
		label: string;
		onSelect: () => void;
		danger?: boolean;
		icon?: IconName;
	};
</script>

<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import Menu from '$lib/components/ui/DropdownMenu.svelte';
	import { menuItem } from '$lib/styles';
	import Icon from './Icon.svelte';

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
	contentClass="w-max max-w-64 min-w-44"
>
	{#snippet trigger()}
		<Icon name="row-menu" class="h-5 w-5" />
	{/snippet}
	<div class="py-1.5">
		{#each items as item (item.label)}
			<DropdownMenu.Item
				class="{menuItem} gap-3 {item.danger ? 'text-rose-600' : 'text-zinc-700'}"
				onSelect={item.onSelect}
			>
				{#if item.icon}
					<Icon
						name={item.icon}
						class="h-4.5 w-4.5 shrink-0 {item.danger ? '' : 'text-zinc-500'}"
					/>
				{/if}
				{item.label}
			</DropdownMenu.Item>
		{/each}
	</div>
</Menu>
