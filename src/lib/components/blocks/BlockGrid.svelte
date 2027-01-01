<script lang="ts" module>
	import { GAP_PX, ROW_PX, ROW_STEP } from '$lib/domain/blockLayout';

	/** Two columns take a computer's window and this much of it for the blocks: Tailwind's `beside:`. */
	const TWO_COLUMNS_PX = 912;
	/** For what a card says only where its height is not its own: beside other cards. */
	export const BESIDE_ONLY_HIDDEN = 'beside:hidden';

	/** What the editor starts from: one column or two, and how tall the page on screen draws its cards. */
	export function measureBlocks() {
		const page = document.querySelector('[data-blocks]');
		const cards = [...(page?.querySelectorAll<HTMLElement>('[data-block]') ?? [])];
		return {
			stacked:
				!matchMedia('(min-width: 64rem)').matches || (page?.clientWidth ?? 0) < TWO_COLUMNS_PX,
			// 8 px to spare: the grid's columns are not quite as wide as the page's.
			rows: Object.fromEntries(
				cards.map((card) => [
					card.dataset.block!,
					Math.ceil((card.offsetHeight + GAP_PX + 8) / ROW_STEP)
				])
			)
		};
	}
</script>

<script lang="ts" generics="Name extends string">
	import type { Snippet } from 'svelte';
	import { settle, type Arrangeable, type BlockLayout } from '$lib/domain/blockLayout';

	/**
	 * A page's blocks where the member put them (#1882): a grid where there is room for two
	 * columns, one column under that. Both are in the server's HTML, so nothing jumps on arrival. A
	 * tile is at least its height, and grows with a card that needs more.
	 */
	let {
		page,
		layout,
		block,
		class: extraClass = ''
	}: {
		page: Arrangeable<Name>;
		layout: BlockLayout<Name>;
		block: Snippet<[Name, number?]>;
		class?: string;
	} = $props();

	const tiles = $derived(settle(layout.grid ?? []));
	const order = $derived(page.stackedBlocks(layout));
</script>

<!-- The default page is two flex columns, never CSS grid auto-placement (the root cause of the
     historical Objectifs mispositioning bug). Under two columns, both pages are one, in the order
     chosen there: the columns' wrappers then leave the layout (`contents`), and `reading-flow` has the
     keyboard and a screen reader take the order that is seen (WCAG 1.3.2, 2.4.3). A browser without
     it keeps the order of the page's code. -->
<div data-blocks class="@container/blocks {extraClass}">
	{#if !layout.grid}
		<div
			class="flex flex-col gap-6 [reading-flow:flex-visual] lg:gap-8 beside:flex-row beside:items-start beside:[reading-flow:normal]"
		>
			{#each page.defaultColumns(layout.hidden) as column, side (side)}
				{#if column.length > 0}
					<div
						class="contents beside:flex beside:min-w-0 beside:flex-1 beside:flex-col beside:gap-8 {side
							? 'beside:basis-[320px]'
							: 'beside:basis-[560px]'}"
					>
						{#each column as name (name)}
							<div
								data-block={name}
								class="order-(--rank) min-w-0 beside:order-none"
								style:--rank={order.indexOf(name)}
							>
								{@render block(name)}
							</div>
						{/each}
					</div>
				{/if}
			{/each}
		</div>
	{:else}
		<div
			class="flex flex-col gap-6 [reading-flow:flex-visual] lg:gap-8 beside:grid beside:grid-cols-12 beside:gap-(--gap) beside:[reading-flow:normal]"
			style:--gap="{GAP_PX}px"
			style:grid-auto-rows="minmax({ROW_PX}px, auto)"
		>
			{#each tiles as { name, x, y, w, h } (name)}
				<div
					data-block={name}
					class="order-(--rank) grid min-w-0 *:min-w-0 beside:order-none beside:[grid-area:var(--area)]"
					style:--rank={order.indexOf(name)}
					style:--area="{y + 1} / {x + 1} / span {h} / span {w}"
				>
					{@render block(name, h)}
				</div>
			{/each}
		</div>
	{/if}
</div>
