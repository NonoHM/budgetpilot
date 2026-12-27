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
	import { fitFontSize, textPx, widestEms } from '$lib/domain/textFit';
	import RollingAmount from './RollingAmount.svelte';

	/**
	 * Key figures side by side: one strip on a wide screen, cards of two on a phone. They share one
	 * size, which shrinks when the widest of them would leave its tile (#1744).
	 */
	let { items }: { items: Kpi[] } = $props();

	const texts = $derived(items.map((item) => item.text));
	const ems = $derived(widestEms(texts));
	/** One thin line between two rows, and none on the last column. */
	const THREE =
		'grid-cols-3 *:nth-[n+4]:border-t *:nth-[n+4]:border-t-zinc-200 *:nth-[3]:border-r-0';
	const THREE_BELOW_XL =
		'grid-cols-3 max-xl:*:nth-[n+4]:border-t max-xl:*:nth-[n+4]:border-t-zinc-200 max-xl:*:nth-[3]:border-r-0 xl:grid-cols-6';
	// Six tiles to a row leave a figure 5.95 em at 1280 and 4.2 em at 1024, where a strip starts.
	// Past that, three to a row keep the size.
	const columns = $derived(ems > 5.95 ? THREE : ems > 4.2 ? THREE_BELOW_XL : 'grid-cols-6');
	// On a phone two tiles share a card while each can hold the figure at 12 px, else one per row.
	const tileWidth = $derived(
		`max(40%, ${(Math.max(...texts.map((text) => textPx(text, 12))) / 16).toFixed(3)}rem)`
	);
	const size = $derived(fitFontSize(1.5, texts));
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
		<div class="{cardBase} p-4">
			<!-- The line stands in the gap, so it is clipped away when the second tile wraps. -->
			<div
				class="grid gap-x-8 gap-y-3 overflow-x-clip"
				style:grid-template-columns="repeat(auto-fill, minmax(min(100%, {tileWidth}), 1fr))"
			>
				{#each pair as item (item.label)}
					<div
						class="relative before:absolute before:inset-y-0 before:-left-[17px] before:w-px before:bg-zinc-200"
					>
						{@render figure(item)}
					</div>
				{/each}
			</div>
		</div>
	{/each}
</div>
