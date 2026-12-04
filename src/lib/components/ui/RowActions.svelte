<script lang="ts" module>
	/** One action of a table row, drawn as a named icon (#1295). */
	export type RowAction = {
		label: string;
		icon: 'edit' | 'delete' | 'key';
		onSelect: () => void;
	};
</script>

<script lang="ts">
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import * as m from '$lib/paraglide/messages';

	// A table row's actions at desktop width: each one an icon, named for its row, with its word as
	// the hover title. Delete is the only red one. Cards at 390 keep the « ⋮ » menu (`RowMenu`).
	let { name, actions }: { name: string; actions: RowAction[] } = $props();
</script>

<div class="flex items-center justify-end gap-1">
	{#each actions as action (action.label)}
		<IconButton
			label={m.common_action_named({ action: action.label, name })}
			title={action.label}
			tone={action.icon === 'delete' ? 'danger' : 'neutral'}
			onclick={action.onSelect}
		>
			<svg
				class="h-4 w-4"
				viewBox="0 0 20 20"
				fill="none"
				stroke="currentColor"
				stroke-width="1.6"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				{#if action.icon === 'edit'}
					<path d="m13.5 3.5 3 3L6 17H3v-3L13.5 3.5Z" />
				{:else if action.icon === 'delete'}
					<path d="M7 8.5v5m3-5v5m3-5v5M4.5 5.5h11M8 5.5V4h4v1.5M6 5.5l.9 10h6.2l.9-10" />
				{:else}
					<circle cx="7" cy="13" r="3.5" />
					<path d="m9.5 10.5 7-7m-3 3 2 2m-4 0 1.5 1.5" />
				{/if}
			</svg>
		</IconButton>
	{/each}
</div>
