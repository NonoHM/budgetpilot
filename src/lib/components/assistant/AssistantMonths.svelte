<script lang="ts">
	import type { Drawing, MonthBar } from '$lib/assistant/visual';
	import * as m from '$lib/paraglide/messages';
	import ChartReader from '../ui/ChartReader.svelte';

	/** A bar per month, or one for what came in and one for what went out. */
	let { chart, label }: { chart: Extract<Drawing, { kind: 'months' }>; label: string } = $props();

	const TONES = { in: 'bg-emerald-500', out: 'bg-zinc-800' };
	const both = $derived(chart.months.some(({ sides }) => sides.length > 1));
</script>

{#if chart.limit}
	<p class="mt-3 flex items-center gap-1.5 text-xs text-muted tabular-nums">
		<i class="w-4 border-t border-dashed border-zinc-500"></i>
		{m.assistant_budget_line({ amount: chart.limit.text })}
	</p>
{:else if both}
	<p class="mt-3 flex flex-wrap gap-x-4 text-xs text-muted">
		{#each [[m.assistant_received(), 'bg-emerald-500'], [m.assistant_spent(), 'bg-zinc-800']] as [name, tone] (tone)}
			<span class="flex items-center gap-1.5">
				<i class="h-2 w-2 rounded-full {tone}"></i>{name}
			</span>
		{/each}
	</p>
{/if}
<div class="mt-2">
	<ChartReader {label} marks={chart.months}>
		{#snippet drawing(read)}
			<div class="relative flex h-36 items-end border-b border-zinc-300">
				{#if chart.limit}
					<div
						class="absolute inset-x-0 border-t border-dashed border-zinc-400"
						style:bottom="{chart.limit.height}%"
					></div>
				{/if}
				{#each chart.months as month, index (month.key)}
					<div
						class="flex h-full flex-1 items-end justify-center gap-0.5 transition-opacity duration-150 {read &&
						read.key !== month.key
							? 'opacity-35'
							: ''}"
					>
						{#each month.sides as side (side.tone)}
							<div
								class="rises max-w-7 flex-1 rounded-t {side.over
									? 'bg-rose-500'
									: TONES[side.tone]}"
								class:mx-1={month.sides.length === 1}
								style:height="{side.height}%"
								style:--i={index}
							></div>
						{/each}
					</div>
				{/each}
			</div>
		{/snippet}
		{#snippet axis()}
			<div class="mt-1.5 flex text-xs text-muted">
				{#each chart.months as { key, short } (key)}
					<span class="min-w-0 flex-1 text-center">{short}</span>
				{/each}
			</div>
		{/snippet}
		{#snippet card(mark)}
			{@const month = mark as MonthBar}
			{#each month.sides as side (side.tone)}
				<div class="tabular-nums">
					<span class="font-semibold text-zinc-900">{side.text}</span>
					{#if month.status}
						<span class={month.status.over ? 'text-rose-600' : 'text-zinc-500'}>
							{month.status.text}
						</span>
					{/if}
				</div>
			{/each}
			<div class="text-zinc-500">{month.name} · {month.count}</div>
		{/snippet}
	</ChartReader>
</div>
