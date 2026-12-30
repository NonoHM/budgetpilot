<script lang="ts" module>
	/** One action of a table row, drawn as a named icon (#1295). */
	export type RowAction = {
		label: string;
		icon: 'edit' | 'delete';
		onSelect: () => void;
	};
</script>

<script lang="ts">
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
		<IconButton
			label={m.common_action_named({ action: action.label, name })}
			title={action.label}
			tone={action.icon === 'delete' ? 'danger' : 'neutral'}
			onclick={action.onSelect}
		>
			<Icon name={action.icon} />
		</IconButton>
	{/each}
</div>
