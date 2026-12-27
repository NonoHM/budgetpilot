<script lang="ts" module>
	export type Kpi = {
		label: string;
		text: string;
		/** An amount: its digits roll when it changes. A count or a rate leaves it out. */
		cents?: number;
		/** The text colour class. */
		tone: string;
		/** A line under the figure, such as the change from last month. */
		note?: string;
	};
</script>

<script lang="ts">
	import { cardBase } from '$lib/styles';
	import { fitFontSize, widestEms } from '$lib/domain/textFit';
	import RollingAmount from './RollingAmount.svelte';

	/**
	 * Key figures side by side: one strip on a wide screen, cards of two on a phone. They share one
	 * size, which shrinks when the widest of them would leave its tile (#1744).
	 */
	let { items }: { items: Kpi[] } = $props();

	const ems = $derived(widestEms(items.map((item) => item.text)));
	// Six tiles to a row leave a figure 5.95 em at 1280 and 4.2 em at 1024, where a strip starts.
	// Past that, three to a row keep the size.
	const columns = $derived(
		ems > 5.95 ? 'grid-cols-3' : ems > 4.2 ? 'grid-cols-3 xl:grid-cols-6' : 'grid-cols-6'
	);
	const size = $derived(fitFontSize('1.5rem', ems));
	const pairs = $derived(
		Array.from({ length: Math.ceil(items.length / 2) }, (_, i) => items.slice(i * 2, i * 2 + 2))
	);
</script>

{#snippet figure(item: Kpi)}
	<div class="text-xs text-zinc-500">{item.label}</div>
	<div class="@container mt-1 text-2xl font-bold tabular-nums lg:-mr-3.5 {item.tone}">
		<div data-kpi-figure style:font-size={size}>
			{#if item.cents === undefined}{item.text}{:else}<RollingAmount
					cents={item.cents}
					text={item.text}
				/>{/if}
		</div>
	</div>
	{#if item.note}
		<div class="mt-0.5 text-xs text-zinc-400">{item.note}</div>
	{/if}
{/snippet}

<div
	data-kpi-strip
	class="hidden divide-x divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 bg-white lg:grid {columns}"
>
	{#each items as item (item.label)}
		<div class="border-t-2 border-zinc-300 px-4 py-3.5">{@render figure(item)}</div>
	{/each}
</div>

<div class="grid grid-cols-1 gap-3 lg:hidden">
	{#each pairs as pair (pair[0].label)}
		<div class="grid grid-cols-2 divide-x divide-zinc-200 {cardBase} p-4">
			{#each pair as item, i (item.label)}
				<div class={i === 0 ? 'pr-4' : 'pl-4'}>{@render figure(item)}</div>
			{/each}
		</div>
	{/each}
</div>
