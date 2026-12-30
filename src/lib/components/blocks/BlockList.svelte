<script lang="ts" generics="Name extends string">
	import { tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import type { Arrangeable, BlockLayout } from '$lib/domain/blockLayout';
	import { dragHandle } from '$lib/dragHandle';
	import { MOTION, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { cardBase, sectionTitle } from '$lib/styles';
	import type { BlockDescriptions } from './BlockCatalogue.svelte';
	import Icon from '../ui/Icon.svelte';
	import IconButton from '../ui/IconButton.svelte';
	import TapLink from '../ui/TapLink.svelte';
	import Tooltip from '../ui/Tooltip.svelte';

	/**
	 * A phone's page folded to its titles (#1882): in one column a place is a rank and there
	 * is no width to choose, and whole cards would make each move several screens long.
	 */
	let {
		page,
		layout,
		blocks,
		onchange,
		announce
	}: {
		page: Arrangeable<Name>;
		layout: BlockLayout<Name>;
		blocks: BlockDescriptions<Name>;
		onchange: (layout: BlockLayout<Name>) => void;
		announce: (text: string) => void;
	} = $props();

	const visible = $derived(page.stackedBlocks(layout));

	const placeOf = (block: Name) =>
		m.layout_place({ position: visible.indexOf(block) + 1, count: visible.length });
	const say = (block: Name) =>
		announce(m.layout_status({ name: blocks[block].label, state: placeOf(block) }));

	let list = $state<HTMLElement>();
	const rowOf = (block: Name) => list?.querySelector<HTMLElement>(`[data-block="${block}"]`);
	const hideButton = (block: Name) =>
		rowOf(block)?.querySelector<HTMLElement>('[data-hide] button');

	// A row that changes place is taken out of the page and put back, which loses the focus.
	async function press(block: Name, by: -1 | 1, button: HTMLElement, keyboard: boolean) {
		const next = page.stepBlock(layout, block, by);
		if (!next) return;
		slides = !keyboard;
		onchange(next);
		await tick();
		say(block);
		button.focus({ preventScroll: true });
		rowOf(block)?.scrollIntoView({ block: 'nearest' });
	}

	async function hide(block: Name) {
		slides = true;
		const at = visible.indexOf(block);
		onchange(page.hideBlock(layout, block));
		announce(m.layout_hidden_status({ name: blocks[block].label }));
		await tick();
		const next = visible[Math.min(at, visible.length - 1)];
		(next ? hideButton(next) : hiddenList?.querySelector('button'))?.focus();
	}

	async function show(block: Name) {
		slides = true;
		onchange(page.showBlock(layout, block));
		await tick();
		say(block);
		hideButton(block)?.focus();
	}

	// Dragging. The row follows the pointer, and the others make room as it passes them.
	let slides = $state(true);
	let dragged = $state<Name>();
	let shift = $state(0);
	let origin: { top: number; layout: BlockLayout<Name>; focus: Element | null } | undefined;
	let hiddenList = $state<HTMLElement>();

	function lift(block: Name) {
		const row = rowOf(block);
		if (!row) return;
		slides = true;
		origin = { top: row.offsetTop, layout, focus: document.activeElement };
		dragged = block;
		shift = 0;
	}

	async function follow(block: Name, dy: number) {
		const row = rowOf(block);
		if (!row || !origin) return;
		const top = origin.top + dy;
		const middle = top + row.offsetHeight / 2;
		const index = visible.filter((name) => {
			const other = rowOf(name)!;
			return name !== block && other.offsetTop + other.offsetHeight / 2 < middle;
		}).length;
		if (index !== visible.indexOf(block)) {
			onchange(page.placeBlock(layout, block, index));
			await tick();
		}
		shift = top - row.offsetTop;
	}

	function drop(block: Name, cancelled: boolean) {
		if (cancelled && origin) onchange(origin.layout);
		const from = shift;
		dragged = undefined;
		shift = 0;
		if (!cancelled) say(block);
		const back = origin?.focus;
		void tick().then(() => back instanceof HTMLElement && back.focus({ preventScroll: true }));
		const settle = motionDuration(MOTION.popoverInMs);
		if (settle)
			rowOf(block)?.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], {
				duration: settle,
				easing: 'cubic-bezier(0.23, 1, 0.32, 1)'
			});
	}
</script>

<ul bind:this={list} aria-label={m.layout_blocks()} class="relative mt-6 grid gap-2">
	{#each visible as block (block)}
		{@const moving = dragged === block}
		<li
			data-block={block}
			style:transform={moving ? `translateY(${shift}px)` : null}
			animate:flip={{ duration: moving || !slides ? 0 : motionDuration(MOTION.pillMs) }}
			class="{cardBase} flex min-h-14 items-center pr-1 {moving
				? 'z-10 border-zinc-400 shadow-lg'
				: ''}"
		>
			<!-- The buttons do the same moves, so the handle is for the pointer alone. -->
			<span
				aria-hidden="true"
				class="flex h-14 w-11 shrink-0 touch-none items-center justify-center text-zinc-500 select-none hover:text-zinc-900 {moving
					? 'cursor-grabbing'
					: 'cursor-grab'}"
				{@attach dragHandle({
					start: () => lift(block),
					move: (_dx, dy) => void follow(block, dy),
					end: (cancelled) => drop(block, cancelled)
				})}
			>
				<Icon name="drag" class="h-5 w-5" />
			</span>
			<span class="min-w-0 flex-1 py-2 text-sm font-semibold text-zinc-900">
				{blocks[block].label}
			</span>
			<span id="layout-place-{block}" class="sr-only">{placeOf(block)}</span>
			{#each [-1, 1] as const as by (by)}
				{@const label = (by < 0 ? m.layout_up : m.layout_down)({
					name: blocks[block].label
				})}
				<IconButton
					{label}
					softDisabled={!page.stepBlock(layout, block, by)}
					aria-describedby={page.stepBlock(layout, block, by) ? undefined : `layout-place-${block}`}
					class={page.stepBlock(layout, block, by) ? '' : 'opacity-40'}
					onclick={(event) =>
						press(block, by, event.currentTarget as HTMLElement, event.detail === 0)}
				>
					<Icon name={by < 0 ? 'arrow-up' : 'arrow-down'} class="h-4.5 w-4.5" />
				</IconButton>
			{/each}
			<span data-hide class="flex">
				<Tooltip label={m.layout_hide()}>
					<IconButton
						label={m.layout_hide_aria({ name: blocks[block].label })}
						onclick={() => hide(block)}
					>
						<!-- Open: the block is shown, as the eye of a list of layers. -->
						<Icon name="eye" class="h-4.5 w-4.5" />
					</IconButton>
				</Tooltip>
			</span>
		</li>
	{/each}
</ul>

{#if layout.hidden.length > 0}
	<h2 class="{sectionTitle} mt-8 text-zinc-900">{m.layout_hidden_heading()}</h2>
	<ul bind:this={hiddenList} class="mt-2 divide-y divide-zinc-200 border-y border-zinc-200">
		{#each layout.hidden as block (block)}
			<li class="flex min-h-14 items-center justify-between gap-3 text-sm text-zinc-500">
				{blocks[block].label}
				<TapLink onclick={() => show(block)}>
					{m.layout_show()}
					<span class="sr-only">{blocks[block].label}</span>
				</TapLink>
			</li>
		{/each}
	</ul>
{/if}
