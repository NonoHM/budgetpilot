<script lang="ts" module>
	import type { IconName } from '../ui/Icon.svelte';

	/** What the member reads of each block, in the order of the panel. `group`: its heading there. */
	export type BlockDescriptions<Name extends string> = Record<
		Name,
		{ label: string; icon: IconName; group: string }
	>;
</script>

<script lang="ts" generics="Name extends string">
	import { SvelteSet } from 'svelte/reactivity';
	import { dragHandle } from '$lib/dragHandle';
	import * as m from '$lib/paraglide/messages';
	import { transitionHover } from '$lib/styles';
	import Collapsible from '../ui/Collapsible.svelte';
	import Badge from '../ui/Badge.svelte';
	import Icon from '../ui/Icon.svelte';

	/**
	 * Every block a page can show, under the headings the navigation column folds the same way: a
	 * block keeps its place in the list whether it is on the page or not, so it is found again.
	 */
	let {
		blocks,
		hidden,
		held,
		onadd,
		drag
	}: {
		blocks: BlockDescriptions<Name>;
		hidden: readonly Name[];
		/** The block under the pointer. */
		held: Name | undefined;
		onadd: (name: Name) => void;
		drag: (name: Name) => Parameters<typeof dragHandle>[0];
	} = $props();

	const names = $derived(Object.keys(blocks) as Name[]);
	const groups = $derived([...new Set(names.map((name) => blocks[name].group))]);
	const folded = new SvelteSet<string>();
</script>

<div class="space-y-3">
	{#each groups as group (group)}
		{@const own = names.filter((name) => blocks[name].group === group)}
		{@const missing = own.filter((name) => hidden.includes(name)).length}
		<Collapsible
			label={group}
			open={!folded.has(group)}
			ontoggle={() => folded.delete(group) || folded.add(group)}
		>
			{#snippet badge()}
				{#if missing > 0}<Badge tone="count">{missing}</Badge>{/if}
			{/snippet}
			<ul class="space-y-0.5">
				{#each own as name (name)}
					{@const { label, icon } = blocks[name]}
					<li>
						{#if hidden.includes(name)}
							<button
								type="button"
								aria-label={m.layout_add({ name: label })}
								class="flex min-h-11 w-full cursor-grab touch-none items-center gap-3 rounded-md px-2.5 text-left text-sm font-medium text-ink hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink {transitionHover} {held ===
								name
									? 'opacity-40'
									: ''}"
								onclick={() => onadd(name)}
								{@attach dragHandle(drag(name))}
							>
								<Icon name={icon} class="h-5 w-5 shrink-0" />
								<span class="min-w-0 flex-1">{label}</span>
								<Icon name="add" class="h-4.5 w-4.5 shrink-0" />
							</button>
						{:else}
							<div class="flex min-h-11 items-center gap-3 px-2.5 text-sm text-muted">
								<Icon name={icon} class="h-5 w-5 shrink-0" />
								<span class="min-w-0 flex-1">{label}</span>
								<Icon name="check" class="h-4.5 w-4.5 shrink-0" />
								<span class="sr-only">{m.layout_shown()}</span>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</Collapsible>
	{/each}
</div>
