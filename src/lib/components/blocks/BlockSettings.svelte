<script lang="ts" generics="Name extends string">
	import { Popover } from 'bits-ui';
	import type { Arrangeable, Direction, PlacedTile } from '$lib/domain/blockLayout';
	import * as m from '$lib/paraglide/messages';
	import { popoverMotion } from '$lib/styles';
	import Icon, { type IconName } from '../ui/Icon.svelte';
	import IconButton from '../ui/IconButton.svelte';

	/** Every move and size of one block of a page, a press at a time (WCAG 2.2, 2.5.7). */
	let {
		page,
		name,
		tile,
		tiles,
		onpress,
		class: triggerClass
	}: {
		page: Arrangeable<Name>;
		name: string;
		tile: PlacedTile<Name>;
		tiles: PlacedTile<Name>[];
		onpress: (next: PlacedTile<Name>[] | null) => void;
		class: string;
	} = $props();

	const uid = $props.id();
	const DIRECTIONS: { to: Direction; icon: IconName; label: () => string; class: string }[] = [
		{ to: 'up', icon: 'arrow-up', label: m.layout_move_up, class: 'col-start-2' },
		{
			to: 'left',
			icon: 'arrow-left',
			label: m.layout_move_left,
			class: 'col-start-1 row-start-2'
		},
		{
			to: 'down',
			icon: 'arrow-down',
			label: m.layout_move_down,
			class: 'col-start-2 row-start-2'
		},
		{
			to: 'right',
			icon: 'arrow-right',
			label: m.layout_move_right,
			class: 'col-start-3 row-start-2'
		}
	];
	const sizes = $derived([
		{
			label: m.layout_width(),
			value: tile.w,
			less: { label: m.layout_narrower(), next: page.growTile(tiles, tile.name, -1, 0) },
			more: { label: m.layout_wider(), next: page.growTile(tiles, tile.name, 1, 0) }
		},
		{
			label: m.layout_height(),
			value: tile.h,
			less: { label: m.layout_shorter(), next: page.growTile(tiles, tile.name, 0, -1) },
			more: { label: m.layout_taller(), next: page.growTile(tiles, tile.name, 0, 1) }
		}
	]);
</script>

{#snippet step(label: string, icon: IconName, next: PlacedTile<Name>[] | null, extraClass = '')}
	<IconButton
		{label}
		class="{extraClass} {next ? '' : 'opacity-40'}"
		softDisabled={!next}
		aria-describedby="{uid}-state"
		onclick={() => onpress(next)}
	>
		<Icon name={icon} class="h-4.5 w-4.5" />
	</IconButton>
{/snippet}

<Popover.Root>
	<Popover.Trigger class={triggerClass} aria-label={m.layout_settings({ name })}>
		<Icon name="more" class="h-5 w-5" />
	</Popover.Trigger>
	<Popover.Portal>
		<Popover.Content
			side="right"
			align="start"
			sideOffset={8}
			collisionPadding={8}
			aria-label={m.layout_settings({ name })}
			class="z-50 flex w-64 origin-(--bits-popover-content-transform-origin) flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-3 pl-4 shadow-lg {popoverMotion}"
		>
			<div class="flex items-center justify-between gap-2">
				<span class="text-sm text-zinc-600">{m.layout_move()}</span>
				<div class="grid grid-cols-3">
					{#each DIRECTIONS as { to, icon, label, class: place } (to)}
						{@render step(label(), icon, page.stepTile(tiles, tile.name, to), place)}
					{/each}
				</div>
			</div>
			{#each sizes as { label, value, less, more } (label)}
				<div class="flex items-center justify-between gap-2 border-t border-zinc-100 pt-2">
					<span class="text-sm text-zinc-600">{label}</span>
					<div class="flex items-center">
						{@render step(less.label, 'less', less.next)}
						<span class="w-11 text-center text-sm font-semibold tabular-nums">{value}</span>
						{@render step(more.label, 'add', more.next)}
					</div>
				</div>
			{/each}
			<span id="{uid}-state" class="sr-only">
				{m.layout_tile_state({
					column: tile.x + 1,
					row: tile.y + 1,
					w: tile.w,
					h: tile.h
				})}
			</span>
		</Popover.Content>
	</Popover.Portal>
</Popover.Root>
