<script lang="ts">
	import { Command } from 'bits-ui';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { normalizeForMatch } from '$lib/domain/normalize';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	/**
	 * The categories to pick one from, in a popover or a sheet: a pick acts at once. `Combobox` is the
	 * field of a form, which keeps its value.
	 */
	let {
		categories,
		colorOf,
		onpick
	}: {
		categories: readonly { id: string; name: string }[];
		/** The class of a category's dot. */
		colorOf: (name: string) => string;
		onpick: (id: string) => void;
	} = $props();

	let query = $state('');
	const sorted = $derived(
		categories
			.map(({ id, name }) => ({ id, label: categoryDisplayName(name), color: colorOf(name) }))
			.sort((a, b) => a.label.localeCompare(b.label, getLocale()))
	);
	const found = $derived(
		sorted.filter(({ label }) => normalizeForMatch(label).includes(normalizeForMatch(query.trim())))
	);
</script>

<!-- `vimBindings` would take Ctrl+P, J and others from the browser. The initial scroll runs before a
     popover is placed, and took the page back to its top. -->
<Command.Root
	shouldFilter={false}
	vimBindings={false}
	disableInitialScroll
	class="flex min-h-0 flex-col"
>
	<Command.Input
		bind:value={query}
		aria-label={m.select_category_search()}
		placeholder={m.select_category_search()}
		maxlength={60}
		class="h-11 w-full shrink-0 rounded-xl border border-zinc-500 bg-white px-3 text-base text-zinc-900 placeholder:text-zinc-500 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-400 focus:outline-none lg:text-sm"
	/>
	<Command.List
		aria-label={m.transactions_table_category()}
		class="mt-1 min-h-0 overflow-y-auto overscroll-contain lg:max-h-72"
	>
		{#each found as { id, label, color } (id)}
			<Command.Item
				value={id}
				onSelect={() => onpick(id)}
				class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm text-zinc-900 outline-none data-[selected]:bg-surface-hover"
			>
				<span class="h-2 w-2 shrink-0 rounded-full {color}"></span>
				<span class="min-w-0 truncate" title={label}>{label}</span>
			</Command.Item>
		{/each}
	</Command.List>
	{#if found.length === 0}
		<p class="px-3 py-3 text-sm text-zinc-600">{m.common_combobox_no_results()}</p>
	{/if}
	<span class="sr-only" aria-live="polite">
		{query.trim() && found.length === 0 ? m.common_combobox_no_results() : ''}
	</span>
</Command.Root>
