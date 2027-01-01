<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Snippet } from 'svelte';
	import type { Bar, ListRow, Visual } from '$lib/assistant/visual';
	import * as m from '$lib/paraglide/messages';
	import Icon from '../ui/Icon.svelte';
	import LeftOutNotice from '../ui/LeftOutNotice.svelte';
	import ProgressBar from '../ui/ProgressBar.svelte';
	import AssistantCurve from './AssistantCurve.svelte';
	import AssistantMonths from './AssistantMonths.svelte';

	/** One answer, drawn: a caption, a figure, at most one drawing, and the page to look further on. */
	let { visual, arrives }: { visual: Visual; arrives: boolean } = $props();

	const drawing = $derived(visual.drawing);
	/** The payment read on the line of days: its dot and its row light each other. */
	let lit = $state<number | null>(null);

	const TONES = { in: 'bg-emerald-500', out: 'bg-zinc-800' };

	function lightNearest(
		event: PointerEvent & { currentTarget: HTMLElement },
		rows: ListRow[]
	): void {
		const box = event.currentTarget.getBoundingClientRect();
		const at = (event.clientX - box.left) / box.width;
		const far = rows.map((row) => Math.abs((row.at ?? 0) - at));
		lit = far.indexOf(Math.min(...far));
	}
</script>

{#snippet line(row: { href?: string }, content: Snippet)}
	{#if row.href}
		<a
			href={resolve(row.href as '/')}
			class="opens -mx-2 block rounded-lg px-2 pt-1.5 pb-2 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
		>
			{@render content()}
		</a>
	{:else}
		<div class="pt-1.5 pb-2">{@render content()}</div>
	{/if}
{/snippet}

{#snippet bar(share: number, index: number, tone: string, color?: string)}
	<div
		aria-hidden="true"
		class="grows mt-1.5 h-2 min-w-1 rounded-full {color ? '' : tone}"
		style:width="{share}%"
		style:background-color={color}
		style:--i={index}
	></div>
{/snippet}

{#snippet bars(rows: Bar[])}
	<div class="mt-3">
		{#each rows as row, index (row.key)}
			{#snippet content()}
				<span class="flex flex-wrap items-baseline gap-x-2">
					<span class="min-w-[30%] flex-1 truncate">{row.label}</span>
					{#if row.aside}<span class="text-xs text-muted tabular-nums">{row.aside}</span>{/if}
					<span class="ml-auto min-w-20 text-right font-medium tabular-nums">{row.text}</span>
				</span>
				{@render bar(row.share, index, TONES[row.tone ?? 'out'], row.color)}
			{/snippet}
			{@render line(row, content)}
		{/each}
	</div>
{/snippet}

{#snippet listed(rows: ListRow[])}
	<ul class="mt-2 divide-y divide-zinc-100">
		{#each rows as row, index (row.key)}
			{#snippet content()}
				<span class="min-w-[30%] flex-1 truncate">{row.label}</span>
				{#if row.date}<span class="text-xs {row.late ? 'text-rose-600' : 'text-muted'}">
						{row.date}
					</span>{/if}
				<span class="ml-auto min-w-16 text-right font-medium tabular-nums">{row.text}</span>
			{/snippet}
			{@const ground = lit === index && row.at !== undefined ? 'bg-zinc-100' : ''}
			<li
				class="part"
				style:--i={index}
				onpointerenter={() => (lit = index)}
				onpointerleave={(event) => event.pointerType === 'mouse' && (lit = null)}
			>
				{#if row.href}
					<a
						href={resolve(row.href as '/')}
						class="opens -mx-2 flex min-h-11 flex-wrap items-center gap-x-3 rounded-lg px-2 py-1.5 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none {ground}"
					>
						{@render content()}
					</a>
				{:else}
					<div
						class="-mx-2 flex min-h-11 flex-wrap items-center gap-x-3 rounded-lg px-2 py-1.5 {ground}"
					>
						{@render content()}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<figure class="text-sm text-ink" class:arrives data-visual={visual.kind}>
	<figcaption class="part">
		<span class="block text-xs wrap-anywhere text-muted">{visual.caption}</span>
		<span class="mt-0.5 flex flex-wrap items-baseline gap-x-2">
			<span class="font-heading text-[1.75rem] leading-9 font-semibold tabular-nums">
				{visual.figure}
			</span>
			{#if visual.beside}<span class="text-sm text-muted tabular-nums">{visual.beside}</span>{/if}
		</span>
		{#if visual.note}
			<span
				class="mt-0.5 block text-xs tabular-nums {visual.note.bad ? 'text-rose-600' : 'text-muted'}"
			>
				{visual.note.text}
			</span>
		{/if}
	</figcaption>

	{#if drawing?.kind === 'bars'}
		{@render bars(drawing.rows)}
	{:else if drawing?.kind === 'pairs'}
		<p class="mt-3 flex flex-wrap gap-x-4 text-xs text-muted">
			{#each [[drawing.now, 'bg-zinc-800'], [drawing.before, 'bg-zinc-300']] as [name, tone] (tone)}
				<span class="flex items-center gap-1.5">
					<i class="h-2 w-2 rounded-full {tone}"></i>{name}
				</span>
			{/each}
		</p>
		<div class="mt-2">
			{#each drawing.rows as row, index (row.key)}
				{#snippet content()}
					<span class="flex flex-wrap items-baseline justify-between gap-x-2">
						<span class="min-w-[30%] flex-1 truncate">{row.label}</span>
						<span class="ml-auto font-medium tabular-nums">{row.change}</span>
					</span>
					{#each [{ share: row.share, text: row.text, tone: 'bg-zinc-800' }, { share: row.beforeShare, text: row.beforeText, tone: 'bg-zinc-300' }] as side (side.tone)}
						<span class="mt-1 flex items-center gap-2">
							<span class="min-w-0 flex-1">
								<span
									aria-hidden="true"
									class="grows block h-2 min-w-1 rounded-full {side.tone}"
									style:width="{side.share}%"
									style:--i={index}
								></span>
							</span>
							<span class="ml-auto min-w-20 text-right text-xs text-muted tabular-nums">
								{side.text}
							</span>
						</span>
					{/each}
				{/snippet}
				{@render line(row, content)}
			{/each}
		</div>
	{:else if drawing?.kind === 'months'}
		<AssistantMonths chart={drawing} label={visual.caption} />
	{:else if drawing?.kind === 'curve'}
		<AssistantCurve chart={drawing} label={visual.caption} bad={visual.note?.bad ?? false} />
	{:else if drawing?.kind === 'gauge'}
		<ProgressBar percent={drawing.percent} tone={drawing.tone} class="mt-3" />
		<p class="mt-2 text-xs tabular-nums {drawing.over ? 'text-rose-600' : 'text-muted'}">
			{drawing.text}
		</p>
		{#if drawing.rows.length > 0}{@render listed(drawing.rows)}{/if}
	{:else if drawing?.kind === 'gauges'}
		<div class="mt-3">
			{#each drawing.rows as row (row.key)}
				{#snippet content()}
					<span class="flex flex-wrap items-baseline justify-between gap-x-2">
						<span class="min-w-[30%] flex-1 truncate">{row.label}</span>
						<span class="ml-auto tabular-nums {row.over ? 'text-rose-600' : 'text-muted'}">
							{row.text}
						</span>
					</span>
					<ProgressBar percent={row.percent} tone={row.tone} class="mt-2" />
				{/snippet}
				{@render line(row, content)}
			{/each}
		</div>
	{:else if drawing?.kind === 'rows'}
		{@const { rows, end } = drawing}
		{#if end}
			<!-- Nothing here that the rows do not say. -->
			<div
				aria-hidden="true"
				class="relative mx-1.5 mt-5 h-9 touch-pan-y"
				onpointermove={(event) => lightNearest(event, rows)}
				onpointerdown={(event) => lightNearest(event, rows)}
				onpointerleave={(event) => event.pointerType === 'mouse' && (lit = null)}
			>
				<div class="absolute -inset-x-1.5 top-1.5 h-0.5 rounded bg-zinc-200"></div>
				{#each rows as row, index (row.key)}
					<span
						class="absolute top-0 h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-surface transition-[opacity,scale] duration-150 motion-reduce:transition-none {row.late
							? 'bg-rose-500'
							: 'bg-zinc-900'}"
						style:left="{(row.at ?? 0) * 100}%"
						style:opacity={lit !== null && lit !== index ? 0.35 : 1}
						style:scale={lit === index ? 1.3 : 1}
					></span>
				{/each}
				<span class="absolute top-4 -left-1.5 text-xs text-muted">{m.assistant_today_short()}</span>
				<span class="absolute top-4 -right-1.5 text-xs text-muted">{end}</span>
			</div>
		{/if}
		{@render listed(rows)}
	{/if}

	{#if visual.more}
		<p class="mt-1 text-xs text-muted">{m.assistant_more({ count: visual.more })}</p>
	{/if}
	{#if visual.leftOut}<LeftOutNotice leftOut={visual.leftOut} class="mt-2" />{/if}
	<a
		href={resolve(visual.link.href as '/')}
		class="part mt-1 inline-flex min-h-11 items-center gap-1 rounded-lg font-medium text-zinc-700 hover:text-ink focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
	>
		{visual.link.label}<Icon name="chevron-right" class="h-4 w-4 shrink-0" />
	</a>
</figure>

<style>
	/* A row of figures opens its transactions: the ground answers, nothing moves. */
	.opens {
		transition: background-color 120ms;
	}
	.opens:active {
		background-color: var(--color-zinc-100);
	}
	@media (hover: hover) {
		.opens:hover {
			background-color: var(--color-zinc-100);
		}
	}
	/* Each drawing arrives once, in an answer that has just come. */
	@media (prefers-reduced-motion: no-preference) {
		.arrives {
			--ease: var(--ease-settle);
		}
		.arrives :global(.part) {
			animation: part 260ms var(--ease) backwards;
			animation-delay: calc(var(--i, 0) * 45ms);
		}
		.arrives .grows,
		.arrives :global([data-progress] > div) {
			transform-origin: left;
			animation: grows 500ms var(--ease) backwards;
			animation-delay: calc(var(--i, 0) * 40ms);
		}
		.arrives :global(.rises) {
			transform-origin: bottom;
			animation: rises 500ms var(--ease) backwards;
			animation-delay: calc(var(--i, 0) * 40ms);
		}
		.arrives :global(.draws) {
			animation: draws 800ms var(--ease) backwards;
		}
	}
	@keyframes part {
		from {
			opacity: 0;
		}
	}
	@keyframes grows {
		from {
			transform: scaleX(0);
		}
	}
	@keyframes rises {
		from {
			transform: scaleY(0);
		}
	}
	@keyframes draws {
		from {
			clip-path: inset(-5% 100% -5% 0);
		}
		to {
			clip-path: inset(-5% 0 -5% 0);
		}
	}
</style>
