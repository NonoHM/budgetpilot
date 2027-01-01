<script lang="ts">
	import type { CurvePoint, Drawing } from '$lib/assistant/visual';
	import * as m from '$lib/paraglide/messages';
	import ChartReader from '../ui/ChartReader.svelte';

	/** A balance or a net worth over time, with a dot on the point the figure is about. */
	let {
		chart,
		label,
		bad
	}: { chart: Extract<Drawing, { kind: 'curve' }>; label: string; bad: boolean } = $props();

	const uid = $props.id();
	const { points, marked, zero, from, to } = $derived(chart);
	const path = $derived(
		points.map(({ at, top }, index) => `${index === 0 ? 'M' : 'L'}${at * 100},${top}`).join('')
	);
	/** Three, and how many more: a fourth alone takes the same line. */
	const shown = ({ planned }: CurvePoint) => (planned.length > 4 ? 3 : 4);
</script>

<div class="mt-4">
	<ChartReader {label} marks={points}>
		{#snippet drawing(read)}
			{@const dot = points.find(({ key }) => key === read?.key) ?? points[marked]}
			<div class="relative h-44">
				<svg
					class="draws absolute inset-0 h-full w-full overflow-visible"
					viewBox="0 0 100 100"
					preserveAspectRatio="none"
				>
					<defs>
						<linearGradient id="{uid}-area" x1="0" y1="0" x2="0" y2="1">
							<stop offset="0%" stop-color="var(--color-zinc-900)" stop-opacity="0.12" />
							<stop offset="100%" stop-color="var(--color-zinc-900)" stop-opacity="0" />
						</linearGradient>
					</defs>
					<path
						d="{path}L{points[points.length - 1].at * 100},100L{points[0].at * 100},100Z"
						fill="url(#{uid}-area)"
					/>
					{#if zero !== undefined}
						<line
							x1="0"
							x2="100"
							y1={zero}
							y2={zero}
							stroke="var(--color-zinc-300)"
							vector-effect="non-scaling-stroke"
						/>
					{/if}
					<path
						d={path}
						fill="none"
						stroke="var(--color-zinc-900)"
						stroke-width="2"
						stroke-linejoin="round"
						vector-effect="non-scaling-stroke"
					/>
				</svg>
				<span
					class="part absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface {bad &&
					!read
						? 'bg-rose-600'
						: 'bg-zinc-900'}"
					style:left="{dot.at * 100}%"
					style:top="{dot.top}%"
				></span>
			</div>
		{/snippet}
		{#snippet axis()}
			<div class="mt-1.5 flex justify-between gap-4 text-xs text-muted">
				<span>{from}</span><span>{to}</span>
			</div>
		{/snippet}
		{#snippet card(mark)}
			{@const point = mark as CurvePoint}
			<div class="font-semibold text-zinc-900 tabular-nums">{point.text}</div>
			<div class="text-zinc-500">{point.when}</div>
			{#if point.change}
				<div class="mt-0.5 text-zinc-500 tabular-nums">
					{m.assistant_in_a_month({ change: point.change })}
				</div>
			{/if}
			{#each point.planned.slice(0, shown(point)) as event, index (index)}
				<div
					class="flex max-w-60 justify-between gap-4 text-zinc-500 {index === 0
						? 'mt-1 border-t border-zinc-100 pt-1'
						: ''}"
				>
					<span class="truncate">{event.label}</span>
					<span class="font-medium text-zinc-700 tabular-nums">{event.text}</span>
				</div>
			{/each}
			{#if point.planned.length > shown(point)}
				<div class="text-zinc-500">
					{m.assistant_more({ count: point.planned.length - shown(point) })}
				</div>
			{/if}
		{/snippet}
	</ChartReader>
</div>
