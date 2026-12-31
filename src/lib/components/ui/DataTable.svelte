<script lang="ts" module>
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	export interface DataColumn<Row> {
		key: string;
		label: string;
		cell: Snippet<[Row]>;
		/**
		 * Its width, on the cell and on the block inside: `w-…` on a `<td>` alone is only a hint.
		 * Without one the column takes what the others leave, 180 px at least, and cuts its content
		 * rather than grow. Past that the table scrolls sideways in its card.
		 */
		width?: string;
		/** When it steps aside (`hidden xl:table-cell`). */
		shown?: string;
		/** Figures: title and cells at the right edge. */
		end?: boolean;
		/** Its title is for a screen reader alone: a column of buttons says what it is. */
		titleHidden?: boolean;
	}

	/** Rows to tick (#1879): a first column of checks, and the whole row ticks. */
	export interface RowPicking<Row> {
		picked: (row: Row) => boolean;
		label: (row: Row) => string;
		allLabel: string;
		onpick: (rows: readonly Row[], on: boolean) => void;
	}
</script>

<script lang="ts" generics="Row extends { id: string }, SortKey extends string">
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import type { TableSort } from '$lib/domain/tableSort';
	import { dragHandle } from '$lib/dragHandle';
	import { EASE_IN_OUT, MOTION, prefersReducedMotion } from '$lib/motion';
	import { tableHead, transitionHover } from '$lib/styles';
	import CheckMark from './CheckMark.svelte';
	import Icon from './Icon.svelte';

	/**
	 * The one table of a screen that sorts (#1879). The screen gives its columns, in order, and what
	 * each cell draws; the table owns the head, the widths and the sort links. A sort is a link: it
	 * works without JavaScript, stays in the address, and Back undoes it.
	 *
	 * With `onplace` a title is also dragged to move its column. It is a shortcut: the screen shows a
	 * `ColumnsMenu`, whose buttons do the same (WCAG 2.2, 2.5.7).
	 */
	let {
		columns,
		rows,
		row: rowAttributes,
		sort,
		sortable = [],
		sortHref,
		onplace,
		picking
	}: {
		columns: DataColumn<Row>[];
		rows: readonly Row[];
		/** What a row carries. One that opens on a click also needs a button in a cell, for the keyboard. */
		row?: (row: Row) => HTMLAttributes<HTMLTableRowElement>;
		sort?: TableSort<SortKey>;
		/** The columns whose title sorts. */
		sortable?: readonly SortKey[];
		sortHref?: (key: SortKey) => `/${string}`;
		/** A column was dropped: its key, and its index among the others. */
		onplace?: (key: string, index: number) => void;
		picking?: RowPicking<Row>;
	} = $props();

	const sortKey = (column: DataColumn<Row>) => sortable.find((key) => key === column.key);
	const ariaSort = (column: DataColumn<Row>) =>
		sort?.key !== column.key ? undefined : sort.dir === 'asc' ? 'ascending' : 'descending';

	const free = 'w-full min-w-45 max-w-0';
	let table = $state<HTMLTableElement>();
	/** The column in the hand, where its title is, and the edge it would land on. */
	let held = $state<{ key: string; left: number; width: number; line?: number; index?: number }>();
	/** Apart from `held`, which changes at every move: each cell reads this one. */
	const heldKey = $derived(held?.key);
	const heldLabel = $derived(columns.find(({ key }) => key === heldKey)?.label);

	/** The titles on screen: a column that stepped aside at this width is no place to land. */
	const titles = () =>
		[...table!.querySelectorAll<HTMLElement>('thead th[data-key]')]
			.filter((th) => th.checkVisibility())
			.map((th) => ({ key: th.dataset.key!, box: th.getBoundingClientRect() }));

	function lift(key: string) {
		const box = titles().find((title) => title.key === key)!.box;
		held = { key, left: box.left - table!.getBoundingClientRect().left, width: box.width };
	}

	/** `from`: where the title was when it was taken. */
	function follow(key: string, from: number, dx: number, pointer: number) {
		if (!held) return;
		const frame = table!.getBoundingClientRect();
		const shown = titles();
		const others = shown.filter((title) => title.key !== key);
		const next = others.find(({ box }) => pointer < box.left + box.width / 2);
		const last = others.at(-1);
		const left = Math.min(Math.max(0, from + dx), frame.width - held.width);
		const place = next ? others.indexOf(next) : others.length;
		if (!last || place === shown.findIndex((title) => title.key === key)) {
			held = { key, left, width: held.width };
			return;
		}
		const rest = columns.filter((column) => column.key !== key);
		held = {
			key,
			left,
			width: held.width,
			line: Math.min(
				Math.max(1, (next ? next.box.left : last.box.right) - frame.left),
				frame.width - 1
			),
			index: next
				? rest.findIndex((column) => column.key === next.key)
				: rest.findIndex((column) => column.key === last.key) + 1
		};
	}

	function grip(key: string): Parameters<typeof dragHandle>[0] {
		let from = 0;
		return {
			takesClick: true,
			start: () => {
				lift(key);
				from = held!.left;
			},
			move: (dx, _dy, at) => follow(key, from, dx, at.clientX),
			end: (cancelled) => {
				const index = held?.index;
				held = undefined;
				if (!cancelled && index !== undefined) onplace?.(key, index);
			}
		};
	}

	const pickedHere = $derived(picking ? rows.filter(picking.picked).length : 0);
	const all = $derived(rows.length > 0 && pickedHere === rows.length);

	/** A press on a row's words ticks it; its box and its own buttons answer for themselves. */
	const pickOnRow = (row: Row) => (event: MouseEvent) => {
		if ((event.target as Element).closest('label, a, button')) return;
		picking?.onpick([row], !picking.picked(row));
	};

	const order = $derived(columns.map(({ key }) => key).join());
	let drawn = '';
	// What changes place slides there. Not from the keyboard, where one more press may follow at once.
	$effect.pre(() => {
		if (order === drawn) return;
		const first = drawn === '';
		drawn = order;
		if (first || !table || prefersReducedMotion()) return;
		if (document.activeElement?.matches(':focus-visible')) return;
		const before = new Map(titles().map(({ key, box }) => [key, box.left]));
		void tick().then(() => {
			if (!table) return;
			const after = new Map(titles().map(({ key, box }) => [key, box.left]));
			for (const row of table.rows) {
				const { top, bottom } = row.getBoundingClientRect();
				if (bottom < 0 || top > window.innerHeight) continue;
				for (const [at, { key }] of columns.entries()) {
					const by = (before.get(key) ?? NaN) - (after.get(key) ?? NaN);
					if (!by) continue;
					row.cells[at + (picking ? 1 : 0)]?.animate(
						[{ transform: `translateX(${by}px)` }, { transform: 'none' }],
						{
							duration: MOTION.pillMs,
							easing: EASE_IN_OUT
						}
					);
				}
			}
		});
	});
</script>

{#snippet box(label: string, checked: boolean, mixed: boolean, given: readonly Row[])}
	<label
		class="grid h-11 w-full cursor-pointer place-items-center rounded-lg has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-zinc-400 has-[input:focus-visible]:ring-inset"
	>
		<input
			type="checkbox"
			{checked}
			indeterminate={mixed}
			aria-label={label}
			onchange={(event) => {
				picking?.onpick(given, event.currentTarget.checked);
				// A tick refused, past the limit, leaves the native box changed on its own.
				event.currentTarget.checked = checked;
				event.currentTarget.indeterminate = mixed;
			}}
			class="sr-only"
		/>
		<CheckMark {checked} {mixed} draw />
	</label>
{/snippet}

{#snippet grid()}
	<table bind:this={table} class="w-full text-left text-sm">
		<thead class={tableHead}>
			<tr>
				{#if picking}
					<th scope="col" class="w-14 min-w-14 p-0 pl-1">
						{@render box(picking.allLabel, all, pickedHere > 0 && !all, rows)}
					</th>
				{/if}
				{#each columns as column (column.key)}
					{@const key = sortKey(column)}
					<th
						scope="col"
						aria-sort={ariaSort(column)}
						data-key={column.key}
						data-testid="{column.key}-header-cell"
						class="{column.width ?? free} {column.shown ?? ''} px-4 {key
							? ''
							: 'py-2.5'} {column.end ? 'text-right' : ''} {heldKey === column.key
							? 'opacity-40'
							: ''} {onplace && !column.titleHidden
							? `group/title relative cursor-grab touch-pan-y select-none hover:bg-surface-hover ${transitionHover}`
							: ''} {column.titleHidden ? 'relative' : ''}"
						{@attach onplace && !column.titleHidden && dragHandle(grip(column.key))}
					>
						{#if onplace && !column.titleHidden}
							<Icon
								name="drag"
								class="pointer-events-none absolute top-1/2 left-0.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500 opacity-0 group-hover/title:opacity-100 {transitionHover}"
							/>
						{/if}
						{#if key && sortHref}
							<!-- The arrow stands on the side away from the edge, so titles and cells line up. -->
							<a
								href={resolve(sortHref(key) as '/')}
								data-sveltekit-reset="false"
								draggable={onplace ? 'false' : undefined}
								class="group -mx-2 inline-flex h-11 items-center gap-1 rounded-lg px-2 align-middle hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset {transitionHover} {column.end
									? 'flex-row-reverse'
									: ''} {sort?.key === key ? 'text-zinc-900' : ''}"
							>
								{column.label}
								<Icon
									name={sort?.key !== key
										? 'chevrons-up-down'
										: sort.dir === 'asc'
											? 'arrow-up'
											: 'arrow-down'}
									class="h-3.5 w-3.5 shrink-0 {sort?.key === key ? '' : 'text-zinc-500'}"
								/>
							</a>
						{:else if column.titleHidden}
							<span class="sr-only">{column.label}</span>
						{:else}
							{column.label}
						{/if}
					</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each rows as row (row.id)}
				{@const given = rowAttributes?.(row)}
				{@const on = picking?.picked(row) ?? false}
				<tr
					{...given}
					class="border-b border-zinc-100 last:border-0 {picking
						? `cursor-pointer ${transitionHover} ${on ? 'bg-zinc-100' : 'hover:bg-zinc-50'}`
						: ''} {given?.class ?? ''}"
					onclick={picking ? pickOnRow(row) : given?.onclick}
				>
					{#if picking}
						<td class="w-14 min-w-14 p-0 pl-1">
							{@render box(picking.label(row), on, false, [row])}
						</td>
					{/if}
					{#each columns as column (column.key)}
						<td
							class="{column.width ?? free} {column.shown ?? ''} p-0 {heldKey === column.key
								? 'opacity-40'
								: ''}"
						>
							<div
								data-testid="{column.key}-cell"
								class="{column.width ?? ''} px-4 py-3 {column.end ? 'text-right' : ''}"
							>
								{@render column.cell(row)}
							</div>
						</td>
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
{/snippet}

{#if onplace}
	<div class="relative">
		{@render grid()}
		{#if held}
			<!-- Under the pointer wherever it goes, so the hand stays closed and nothing else answers. -->
			<div class="fixed inset-0 z-40 cursor-grabbing"></div>
			{#if held.line !== undefined}
				<div
					data-testid="column-landing"
					class="pointer-events-none absolute inset-y-0 z-20 -ml-px w-0.5 bg-zinc-900"
					style:left="{held.line}px"
				></div>
			{/if}
			<div
				data-testid="column-held"
				class="pointer-events-none absolute top-1 left-0 z-20 flex h-9 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2 text-xs font-semibold text-zinc-900 shadow-lg"
				style:min-width="{Math.min(held.width, 200)}px"
				style:transform="translateX({held.left}px)"
			>
				<Icon name="drag" class="h-4 w-4 shrink-0 text-zinc-500" />
				<span class="whitespace-nowrap">{heldLabel}</span>
			</div>
		{/if}
	</div>
{:else}
	{@render grid()}
{/if}
