<script lang="ts" module>
	/** One action of a table row, drawn as a named icon (#1295). */
	export type RowAction = {
		label: string;
		icon: 'edit' | 'delete' | 'key';
		/** A short word shown beside an icon that is not universal on its own (the key). */
		text?: string;
		onSelect: () => void;
	};
</script>

<script lang="ts">
	import Button from '$lib/components/Button.svelte';
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import * as m from '$lib/paraglide/messages';

	// A table row's actions at desktop width: each one an icon, named for its row, with its word as
	// the hover title. Delete is the only red one. Cards at 390 keep the « ⋮ » menu (`RowMenu`).
	let { name, actions }: { name: string; actions: RowAction[] } = $props();
</script>

<!-- -my-3: the 44 px targets overhang the cell rather than make the row taller than its text. -->
<div class="-my-3 flex items-center justify-end gap-1">
	{#each actions as action (action.label)}
		{#if action.text}
			<Button
				variant="ghost"
				size="sm"
				class="inline-flex h-11 items-center gap-1.5 font-medium whitespace-nowrap text-zinc-600 {action.icon ===
				'delete'
					? 'hover:bg-rose-50 hover:text-rose-700'
					: ''}"
				aria-label={m.common_action_named({ action: action.label, name })}
				title={action.label}
				onclick={action.onSelect}
			>
				<Icon name={action.icon} />
				{action.text}
			</Button>
		{:else}
			<IconButton
				label={m.common_action_named({ action: action.label, name })}
				title={action.label}
				tone={action.icon === 'delete' ? 'danger' : 'neutral'}
				onclick={action.onSelect}
			>
				<Icon name={action.icon} />
			</IconButton>
		{/if}
	{/each}
</div>
