<script lang="ts">
	import { describeDialogWith } from '$lib/dialogDescription.svelte';

	// What an action touches and what becomes of it, one line each: the body of a confirmation whose
	// consequences would otherwise be sentences nobody reads (owner, 2026-12-27).
	let { rows }: { rows: { what: string; becomes: string }[] } = $props();

	const id = $props.id();
	describeDialogWith(id);
</script>

<dl {id} class="space-y-2.5 rounded-xl bg-zinc-50 px-4 py-3 text-left text-sm">
	{#each rows as { what, becomes } (what)}
		<div class="flex items-baseline justify-between gap-4">
			<dt class="text-zinc-600">{what}</dt>
			<dd class="text-right font-medium text-zinc-900">{becomes}</dd>
		</div>
	{/each}
</dl>
