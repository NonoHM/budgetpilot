<script lang="ts" generics="Name extends string">
	import { flushSync, onDestroy, tick, type Snippet } from 'svelte';
	import {
		GAP_PX,
		GRID_COLUMNS,
		ROW_PX,
		ROW_STEP,
		type Arrangeable,
		type Direction,
		type Edges,
		type PlacedTile
	} from '$lib/domain/blockLayout';
	import { dragHandle } from '$lib/dragHandle';
	import { MOTION, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import BlockCatalogue, { type BlockDescriptions } from './BlockCatalogue.svelte';
	import BlockSettings from './BlockSettings.svelte';
	import Icon from '../ui/Icon.svelte';
	import SidePanel from '../ui/SidePanel.svelte';

	/**
	 * The page itself, smaller only while the panel is open beside it (#1882): its real cards, moved
	 * by dragging them and sized by pulling an edge or a corner. Every gesture has a key and a button
	 * (WCAG 2.2, 2.5.7). What a card shows cannot be used meanwhile: it is `inert`.
	 */
	let {
		page,
		tiles,
		hidden,
		full,
		room,
		adding = $bindable(),
		blocks,
		lead,
		block,
		onmoved,
		onhide,
		announce
	}: {
		page: Arrangeable<Name>;
		tiles: PlacedTile<Name>[];
		hidden: Name[];
		/** The width of the page, and what is left of it beside the panel: the page shrinks to fit. */
		full: number;
		room: number;
		/** The panel of blocks to add is open. */
		adding: boolean;
		blocks: BlockDescriptions<Name>;
		/** What leads the page and cannot move. */
		lead: Snippet;
		block: Snippet<[Name, number]>;
		/** Every tile once a gesture is over. A block that was hidden is in the list once added. */
		onmoved: (tiles: PlacedTile<Name>[]) => void;
		onhide: (name: Name) => void;
		announce: (text: string) => void;
	} = $props();

	const zoom = $derived(full > 0 ? room / full : 1);
	const [column, row] = $derived([((full + GAP_PX) / GRID_COLUMNS) * zoom, ROW_STEP * zoom]);

	let grid = $state<HTMLElement>();
	let panel = $state<HTMLElement>();
	let selected = $state<Name>();

	/** In px of the screen, from the grid's corner. */
	type Box = { left: number; top: number; width: number; height: number };
	type Gesture = {
		name: Name;
		/** What is held: the whole card, or these edges. */
		edges: Edges | null;
		base: PlacedTile<Name>[];
		box: Box;
		/** From the card's corner to the pointer. */
		grab: { x: number; y: number };
		/** The tiles if it were released now. Null: over nothing that takes it. */
		shown: PlacedTile<Name>[] | null;
		fresh: boolean;
		leaving: boolean;
		pointer: { x: number; y: number };
		scrolled: number;
	};
	let held = $state.raw<Gesture>();
	const shown = $derived(held?.shown ?? tiles);
	/** The card held stays in the page over the panel, where no tile is left for it. */
	const drawn = $derived.by(() => {
		const own = held && !held.shown?.some((tile) => tile.name === held?.name) && held.base;
		return own ? [...shown, ...own.filter((tile) => tile.name === held?.name)] : shown;
	});
	const ordered = $derived(shown.map((tile) => tile.name));
	const slot = ({ x, y, w, h }: PlacedTile<Name>): Box => ({
		left: x * column,
		top: y * row,
		width: w * column - GAP_PX * zoom,
		height: h * row - GAP_PX * zoom
	});

	const within = (element: HTMLElement | undefined, { x, y }: { x: number; y: number }) => {
		const at = element?.getBoundingClientRect();
		return !!at && x >= at.left && x <= at.right && y >= at.top && y <= at.bottom;
	};

	function grab(name: Name, edges: Edges | null) {
		const tile = tiles.find((one) => one.name === name);
		selected = name;
		const box = tile
			? slot(tile)
			: { left: 0, top: 0, width: 5 * column - GAP_PX * zoom, height: page.heightOf(name) * row };
		held = {
			name,
			edges,
			base: tiles,
			box,
			grab: { x: 0, y: 0 },
			shown: tiles,
			fresh: !tile,
			leaving: false,
			pointer: { x: 0, y: 0 },
			scrolled: window.scrollY
		};
		scrollNearEdges();
	}

	const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
	const slides = new WeakMap<HTMLElement, Animation>();
	/**
	 * The tiles that a change moves slide to their new place, from wherever they are seen: under a
	 * pointer the next change comes before the last slide is over, which `animate:flip` does not take.
	 */
	function slide(change: () => void) {
		const ms = motionDuration(MOTION.pillMs);
		const items = () => [...(grid?.querySelectorAll<HTMLElement>('[data-block]') ?? [])];
		const seen = new Map(items().map((item) => [item, item.getBoundingClientRect()]));
		flushSync(change);
		for (const item of items()) {
			const from = seen.get(item);
			slides.get(item)?.cancel();
			slides.delete(item);
			if (!from || !ms || item.dataset.block === held?.name) continue;
			const to = item.getBoundingClientRect();
			const [dx, dy] = [(from.left - to.left) / zoom, (from.top - to.top) / zoom];
			if (Math.abs(dx) + Math.abs(dy) < 1) continue;
			const frames = [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }];
			slides.set(item, item.animate(frames, { duration: ms, easing: EASE_OUT }));
		}
	}

	/** A pointer moves far more often than a tile does. */
	function hold(next: Gesture) {
		const moved = JSON.stringify(next.shown) !== JSON.stringify(held?.shown);
		if (moved) slide(() => (held = next));
		else held = { ...next, shown: held!.shown };
	}

	let start: { box: Box; pointer: { x: number; y: number } } | undefined;
	function follow(dx: number, dy: number, at: { clientX: number; clientY: number }) {
		if (!held || !grid) return;
		const pointer = { x: at.clientX, y: at.clientY };
		start ??= { box: held.box, pointer: { x: pointer.x - dx, y: pointer.y - dy } };
		const down = dy + window.scrollY - held.scrolled;
		const { name, edges, base } = held;

		if (edges) {
			const { left, top, width, height } = start.box;
			const box = {
				left: edges.left ? left + Math.min(dx, width - row) : left,
				top: edges.top ? top + Math.min(down, height - row / 2) : top,
				width: Math.max(row, width + (edges.left ? -dx : edges.right ? dx : 0)),
				height: Math.max(row / 2, height + (edges.top ? -down : edges.bottom ? down : 0))
			};
			const next = page.resizeTile(
				base,
				name,
				edges,
				Math.round(dx / column),
				Math.round(down / row)
			);
			hold({ ...held, box, pointer, shown: next });
			return;
		}

		const corner = grid.getBoundingClientRect();
		const grabbed = held.fresh
			? { x: start.box.width / 2, y: 24 }
			: {
					x: start.pointer.x - (corner.left + start.box.left),
					y: start.pointer.y - (corner.top + window.scrollY - held.scrolled + start.box.top)
				};
		const leaving = within(panel, pointer);
		const top = pointer.y - grabbed.y - corner.top;
		const over = Math.floor((pointer.x - corner.left) / column);
		const next = leaving
			? held.fresh
				? base
				: base.filter((tile) => tile.name !== name)
			: page.moveTile(base, name, Math.min(GRID_COLUMNS - 1, Math.max(0, over)), top / row);
		const tile = next.find((one) => one.name === name);
		const { width, height } = tile ? slot(tile) : held.box;
		// A card that widens or narrows under the pointer keeps it on the same part of itself.
		const share = grabbed.x / start.box.width;
		hold({
			...held,
			leaving,
			pointer,
			shown: next,
			box: { left: pointer.x - corner.left - share * width, top, width, height }
		});
	}

	/** Held near the top or the bottom of the window, the page goes that way. */
	let frame = 0;
	function scrollNearEdges() {
		const { y } = held?.pointer ?? { y: 0 };
		const reach = 96;
		if (held && start) {
			const by = y < reach ? y - reach : y > innerHeight - reach ? y - innerHeight + reach : 0;
			const before = window.scrollY;
			if (by) window.scrollBy(0, by / 6);
			if (window.scrollY !== before)
				follow(held.pointer.x - start.pointer.x, y - start.pointer.y, {
					clientX: held.pointer.x,
					clientY: y
				});
		}
		if (held) frame = requestAnimationFrame(scrollNearEdges);
	}
	onDestroy(() => cancelAnimationFrame(frame));

	function release(cancelled: boolean) {
		cancelAnimationFrame(frame);
		const done = held;
		start = undefined;
		if (!done) return;
		const to = done.shown?.find((tile) => tile.name === done.name);
		if (cancelled) {
			slide(() => (held = undefined));
			if (tiles.some((tile) => tile.name === done.name)) focusTile(done.name);
			return;
		}
		held = undefined;
		if (!to) {
			if (!done.fresh) remove(done.name);
			return;
		}
		// Put back where it was: the page stays as it is, not turned into a grid of its own.
		if (JSON.stringify(done.shown) !== JSON.stringify(done.base)) commit(done.shown!, done.name);
		// A tile that changes rank is taken out of the page and put back, which loses the focus.
		void tick().then(() => focusTile(done.name));
		const [from, end, ms] = [done.box, slot(to), motionDuration(MOTION.pillMs)];
		if (ms)
			void tick().then(() =>
				cardOf(done.name)?.animate(
					[
						{
							transform: `translate(${(from.left - end.left) / zoom}px, ${(from.top - end.top) / zoom}px)`
						},
						{ transform: 'none' }
					],
					{ duration: ms, easing: EASE_OUT }
				)
			);
	}

	const cardOf = (name: Name) =>
		grid?.querySelector<HTMLElement>(`[data-block="${name}"] [data-card]`);
	const focusTile = (name: Name) =>
		grid
			?.querySelector<HTMLElement>(`[data-block="${name}"] [data-tile]`)
			?.focus({ preventScroll: true });

	const stateOf = ({ x, y, w, h }: PlacedTile<Name>) =>
		m.layout_tile_state({ column: x + 1, row: y + 1, w, h });

	function commit(next: PlacedTile<Name>[], name: Name) {
		onmoved(next);
		const tile = next.find((one) => one.name === name);
		if (tile) announce(m.layout_status({ name: blocks[name].label, state: stateOf(tile) }));
	}

	async function remove(name: Name) {
		const at = ordered.indexOf(name);
		slide(() => onhide(name));
		selected = undefined;
		announce(m.layout_hidden_status({ name: blocks[name].label }));
		await tick();
		const next = ordered[Math.min(at, ordered.length - 1)];
		if (next) focusTile(next);
		else grid?.focus();
	}

	async function add(name: Name) {
		const bottom = Math.max(0, ...tiles.map((tile) => tile.y + tile.h));
		selected = name;
		slide(() => commit(page.moveTile(tiles, name, 0, bottom), name));
		await tick();
		focusTile(name);
		cardOf(name)?.scrollIntoView({ block: 'nearest' });
	}

	/** The keyboard and the panel: no slide, since one more press may follow at once. */
	async function press(next: PlacedTile<Name>[] | null, name: Name) {
		if (!next) return;
		const back = document.activeElement as HTMLElement | null;
		commit(next, name);
		await tick();
		// A tile that changes rank is taken out of the page and put back, which loses the focus.
		back?.focus({ preventScroll: true });
		cardOf(name)?.scrollIntoView({ block: 'nearest' });
	}

	const KEYS: Record<string, [Direction, number, number]> = {
		ArrowUp: ['up', 0, -1],
		ArrowDown: ['down', 0, 1],
		ArrowLeft: ['left', -1, 0],
		ArrowRight: ['right', 1, 0]
	};
	function key(event: KeyboardEvent, name: Name) {
		if (event.key === 'Delete' || event.key === 'Backspace') {
			event.preventDefault();
			void remove(name);
			return;
		}
		const arrow = KEYS[event.key];
		if (!arrow || event.ctrlKey || event.metaKey || event.altKey) return;
		event.preventDefault();
		const [direction, columns, rows] = arrow;
		void press(
			event.shiftKey
				? page.growTile(tiles, name, columns, rows)
				: page.stepTile(tiles, name, direction),
			name
		);
	}

	/** Edges first: a corner lies over the two it joins. */
	const HANDLES: { edges: Edges; class: string }[] = [
		{ edges: { top: true }, class: 'inset-x-4 -top-2 h-4 cursor-ns-resize' },
		{ edges: { bottom: true }, class: 'inset-x-4 -bottom-2 h-4 cursor-ns-resize' },
		{ edges: { left: true }, class: 'inset-y-4 -left-2 w-4 cursor-ew-resize' },
		{ edges: { right: true }, class: 'inset-y-4 -right-2 w-4 cursor-ew-resize' },
		{ edges: { top: true, left: true }, class: '-top-2 -left-2 size-6 cursor-nwse-resize' },
		{ edges: { top: true, right: true }, class: '-top-2 -right-2 size-6 cursor-nesw-resize' },
		{ edges: { bottom: true, left: true }, class: '-bottom-2 -left-2 size-6 cursor-nesw-resize' },
		{ edges: { bottom: true, right: true }, class: '-right-2 -bottom-2 size-6 cursor-nwse-resize' }
	];
	const tileButton =
		'flex size-9 items-center justify-center rounded-full border border-zinc-300 bg-white text-zinc-700 shadow-sm hover:bg-zinc-900 hover:text-white focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none';
	// And a card held past the edge of the page does not widen it.
	const CARRYING = ['cursor-grabbing', '**:cursor-grabbing!', 'overflow-x-clip'];
	// `grabbing` everywhere while a card is held: the pointer runs ahead of it.
	const carrying = $derived(!!held && !held.edges);
	$effect(() => {
		if (!carrying) return;
		document.documentElement.classList.add(...CARRYING);
		return () => document.documentElement.classList.remove(...CARRYING);
	});
</script>

<div
	class="@container/blocks mt-6 transition-[zoom] duration-[180ms] ease-out motion-reduce:transition-none lg:mt-2"
	style:zoom
	style:width="{full}px"
>
	<div inert class="opacity-50">{@render lead()}</div>
	<ul
		role="list"
		bind:this={grid}
		tabindex="-1"
		aria-label={m.layout_blocks()}
		class="relative mt-8 grid grid-cols-12 pb-40 {held ? 'select-none' : ''}"
		style:gap="{GAP_PX}px"
		style:grid-auto-rows="{ROW_PX}px"
	>
		{#each drawn as tile (tile.name)}
			{@const { name } = tile}
			{@const own = held?.name === name ? held : undefined}
			{@const at = slot(tile)}
			<li
				data-block={name}
				class="group relative min-w-0"
				style:grid-area="{tile.y + 1} / {tile.x + 1} / span {tile.h} / span {tile.w}"
				style:z-index={own ? 20 : null}
			>
				{#if own && !own.leaving}
					<!-- Where it lands. -->
					<div
						class="absolute inset-0 rounded-lg border-2 border-dashed border-zinc-400 bg-zinc-200/60"
					></div>
				{/if}
				<div
					data-card
					class="absolute rounded-lg transition-[scale,box-shadow] duration-150 ease-out motion-reduce:transition-none
							{own
						? `shadow-2xl ${own.edges ? '' : 'scale-[1.02] rotate-[0.4deg]'} ${own.leaving ? 'opacity-0' : ''}`
						: held
							? ''
							: 'group-hover:scale-[1.012] group-hover:shadow-lg motion-reduce:group-hover:scale-100'}"
					style:left="{own ? (own.box.left - at.left) / zoom : 0}px"
					style:top="{own ? (own.box.top - at.top) / zoom : 0}px"
					style:width={own ? `${own.box.width / zoom}px` : '100%'}
					style:height={own ? `${own.box.height / zoom}px` : '100%'}
				>
					<div inert class="grid h-full grid-rows-[100%] *:min-w-0 *:overflow-hidden">
						{@render block(name, tile.h)}
					</div>
					<button
						type="button"
						data-tile
						aria-label="{blocks[name].label}, {stateOf(tile)}"
						aria-describedby="layout-help"
						class="absolute inset-0 cursor-grab rounded-lg outline-2 outline-offset-0 focus-visible:outline-zinc-900 active:cursor-grabbing
								{selected === name ? 'outline-zinc-900' : 'outline-transparent group-hover:outline-zinc-400'}"
						onclick={() => (selected = name)}
						onfocus={() => (selected = name)}
						onkeydown={(event) => key(event, name)}
						{@attach dragHandle({
							start: () => grab(name, null),
							move: follow,
							end: release,
							mouseOnly: true
						})}
					></button>
					{#if !held || own?.edges}
						{#each HANDLES as handle (handle.class)}
							<span
								aria-hidden="true"
								class="absolute touch-none {handle.class}"
								{@attach dragHandle({
									start: () => grab(name, handle.edges),
									move: follow,
									end: release
								})}
							>
								{#if Object.keys(handle.edges).length === 2}
									<span
										class="absolute inset-1.5 rounded-full border-2 border-zinc-900 bg-white transition-opacity duration-150 {selected ===
										name
											? ''
											: 'opacity-0 group-hover:opacity-100'}"
									></span>
								{/if}
							</span>
						{/each}
					{/if}
					<!-- A finger scrolls the page from the card, and drags it from here. -->
					<span
						aria-hidden="true"
						class="absolute top-0 left-1/2 hidden h-11 w-16 -translate-x-1/2 touch-none items-center justify-center text-zinc-500 pointer-coarse:flex"
						{@attach dragHandle({ start: () => grab(name, null), move: follow, end: release })}
					>
						<Icon name="drag" class="h-6 w-6 rotate-90" />
					</span>
					{#if own?.edges}
						<span
							class="absolute right-3 bottom-3 rounded-full bg-inverse px-3 py-1 text-base font-semibold text-on-inverse tabular-nums"
						>
							{m.layout_size({ w: tile.w, h: tile.h })}
						</span>
					{:else if !held}
						<div
							class="absolute -top-5 right-7 flex gap-1.5 transition-opacity duration-150 focus-within:opacity-100 {selected ===
							name
								? ''
								: 'opacity-0 group-hover:opacity-100'}"
						>
							<BlockSettings
								{page}
								name={blocks[name].label}
								{tile}
								{tiles}
								class={tileButton}
								onpress={(next) => press(next, name)}
							/>
							<button
								type="button"
								aria-label={m.layout_remove_aria({ name: blocks[name].label })}
								class={tileButton}
								onclick={() => remove(name)}
							>
								<Icon name="close" class="h-5 w-5" />
							</button>
						</div>
					{/if}
				</div>
			</li>
		{/each}
		{#if shown.length === 0}
			<li
				class="col-span-12 row-span-2 flex items-center justify-center rounded-lg border-2 border-dashed border-zinc-300 text-zinc-500"
			>
				{m.layout_empty()}
			</li>
		{/if}
	</ul>
</div>

{#if adding}
	<SidePanel
		title={m.layout_add_block()}
		highlighted={!!held?.leaving && !held.fresh}
		onclose={() => (adding = false)}
		bind:element={panel}
	>
		{#if held?.leaving && !held.fresh}
			<p class="px-2.5 pb-3 text-sm font-medium text-zinc-900">
				{m.layout_remove_drop()}
			</p>
		{/if}
		<BlockCatalogue
			{blocks}
			{hidden}
			held={held?.name}
			onadd={add}
			drag={(name) => ({ start: () => grab(name, null), move: follow, end: release })}
		/>
	</SidePanel>
{/if}
<span id="layout-help" class="sr-only">{m.layout_tile_help()}</span>

<!-- Over the panel, or held from it and not yet over the page: only its name. -->
{#if held && !held.edges && (held.leaving || !held.shown?.some((tile) => tile.name === held?.name))}
	<div
		aria-hidden="true"
		class="pointer-events-none fixed z-50 flex min-h-11 items-center rounded-lg border border-zinc-900 bg-white px-4 text-sm font-medium text-zinc-900 shadow-2xl"
		style:left="{held.pointer.x - 60}px"
		style:top="{held.pointer.y - 22}px"
	>
		{blocks[held.name].label}
	</div>
{/if}
