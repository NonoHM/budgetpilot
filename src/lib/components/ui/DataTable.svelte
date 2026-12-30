<script lang="ts" module>
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	export interface DataColumn<Row> {
		key: string;
		label: string;
		cell: Snippet<[Row]>;
		/**
		 * Its width, on the cell and on the block inside: `w-…` on a `<td>` alone is only a hint.
		 * Without one the column takes what the others leave, and cuts its content rather than grow.
		 */
		width?: string;
		/** When it steps aside (`hidden xl:table-cell`). */
		shown?: string;
		/** Figures: title and cells at the right edge. */
		end?: boolean;
		/** Its title is for a screen reader alone: a column of buttons says what it is. */
		titleHidden?: boolean;
	}
</script>

<script lang="ts" generics="Row extends { id: string }, SortKey extends string">
	import { resolve } from '$app/paths';
	import type { TableSort } from '$lib/domain/tableSort';
	import { tableHead, transitionHover } from '$lib/styles';
	import Icon from './Icon.svelte';

	/**
	 * The one table of a screen that sorts (#1879). The screen gives its columns, in order, and what
	 * each cell draws; the table owns the head, the widths and the sort links. A sort is a link: it
	 * works without JavaScript, stays in the address, and Back undoes it.
	 */
	let {
		columns,
		rows,
		row: rowAttributes,
		sort,
		sortable = [],
		sortHref
	}: {
		columns: DataColumn<Row>[];
		rows: readonly Row[];
		/** What a row carries. One that opens on a click also needs a button in a cell, for the keyboard. */
		row?: (row: Row) => HTMLAttributes<HTMLTableRowElement>;
		sort?: TableSort<SortKey>;
		/** The columns whose title sorts. */
		sortable?: readonly SortKey[];
		sortHref?: (key: SortKey) => `/${string}`;
	} = $props();

	const sortKey = (column: DataColumn<Row>) => sortable.find((key) => key === column.key);
	const ariaSort = (column: DataColumn<Row>) =>
		sort?.key !== column.key ? undefined : sort.dir === 'asc' ? 'ascending' : 'descending';
</script>

<table class="w-full text-left text-sm">
	<thead class={tableHead}>
		<tr>
			{#each columns as column (column.key)}
				{@const key = sortKey(column)}
				<th
					scope="col"
					aria-sort={ariaSort(column)}
					data-testid="{column.key}-header-cell"
					class="{column.width ?? 'w-full max-w-0'} {column.shown ?? ''} px-4 {key
						? ''
						: 'py-2.5'} {column.end ? 'text-right' : ''}"
				>
					{#if key && sortHref}
						<!-- The arrow stands on the side away from the edge, so titles and cells line up. -->
						<a
							href={resolve(sortHref(key) as '/')}
							data-sveltekit-reset="false"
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
			<tr {...given} class="border-b border-zinc-100 last:border-0 {given?.class ?? ''}">
				{#each columns as column (column.key)}
					<td class="{column.width ?? 'w-full max-w-0'} {column.shown ?? ''} p-0">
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
