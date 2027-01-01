<script lang="ts" generics="Name extends string">
	import { tick, untrack, type Snippet } from 'svelte';
	import {
		isDefaultLayout,
		settle,
		type Arrangeable,
		type BlockLayout,
		type PlacedTile
	} from '$lib/domain/blockLayout';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import { headerAction, headerActionPair, headerActions, pageTitle } from '$lib/styles';
	import AlertBanner from '../AlertBanner.svelte';
	import Button from '../Button.svelte';
	import type { BlockDescriptions } from './BlockCatalogue.svelte';
	import BlockCanvas from './BlockCanvas.svelte';
	import BlockList from './BlockList.svelte';
	import Badge from '../ui/Badge.svelte';
	import Icon from '../ui/Icon.svelte';
	import IconButton from '../ui/IconButton.svelte';
	import { SIDE_PANEL_PX } from '../ui/SidePanel.svelte';
	import Tooltip from '../ui/Tooltip.svelte';

	const PANEL_MARGIN_PX = 24;

	/**
	 * Arranging the blocks of a page (#1882): on the page itself where it has two columns, in a list where it
	 * has one. Nothing is kept before « Save », which posts the layout to the page's own action.
	 */
	let {
		page,
		layout,
		blocks,
		rows,
		stacked,
		lead,
		block,
		onsaved,
		oncancel
	}: {
		page: Arrangeable<Name>;
		layout: BlockLayout<Name>;
		blocks: BlockDescriptions<Name>;
		/** How tall the default page draws each card, where known: opening the editor then moves nothing. */
		rows: Partial<Record<Name, number>>;
		stacked: boolean;
		lead: Snippet;
		block: Snippet<[Name, number]>;
		onsaved: (layout: BlockLayout<Name>) => void;
		oncancel: () => void;
	} = $props();

	let saving = $state(false);
	let failed = $state(false);
	let draft = $state.raw(untrack(() => layout));
	const tiles = $derived(draft.grid ? settle(draft.grid) : page.defaultTiles(draft.hidden, rows));
	let announced = $state('');
	const announce = (text: string) => (announced = text);

	/** What is on its way to the server is what stays, also for a drag begun before « Save ». */
	function change(next: BlockLayout<Name>) {
		if (!saving) draft = next;
	}

	function moved(next: PlacedTile<Name>[]) {
		const grid = next.map(({ name, x, w, h }) => ({ name, x, w, h }));
		const held = new Set(grid.map((tile) => tile.name));
		change({ ...draft, grid, hidden: draft.hidden.filter((name) => !held.has(name)) });
	}

	function restoreDefault() {
		draft = page.stored(null);
		announce(m.layout_default_status());
	}

	const atDefault = $derived(isDefaultLayout(draft));

	// The panel sits at the edge of the window, as the navigation does on the left, so the page only
	// gives up what the panel would cover.
	let root = $state<HTMLElement>();
	let full = $state(0);
	let covered = $state(0);
	$effect(() => {
		const frame = root?.closest('main')?.parentElement;
		if (!root || !frame) return;
		const measure = () => {
			const { right } = root!.getBoundingClientRect();
			covered = Math.max(
				0,
				right +
					PANEL_MARGIN_PX +
					SIDE_PANEL_PX -
					frame.clientWidth -
					frame.getBoundingClientRect().left
			);
		};
		// Also when the navigation folds.
		const observer = new ResizeObserver(measure);
		observer.observe(frame);
		return () => observer.disconnect();
	});
	let adding = $state(false);
	const given = $derived(adding ? covered : 0);
	let opener = $state<HTMLElement>();
	let opened = false;
	$effect(() => {
		if (!adding && opened) void tick().then(() => opener?.querySelector('button')?.focus());
		opened = adding;
	});
</script>

<div bind:this={root} bind:clientWidth={full}>
	<div
		class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between {stacked
			? ''
			: 'transition-[margin] duration-[250ms] ease-out motion-reduce:transition-none lg:sticky lg:top-0 lg:z-20 lg:-mt-4 lg:bg-zinc-50 lg:py-4'}"
		style:margin-right={stacked ? null : `${given}px`}
	>
		<h1 class={pageTitle} tabindex="-1" {@attach (node) => node.focus({ preventScroll: true })}>
			{m.layout_edit()}
		</h1>
		<form
			method="POST"
			action="?/saveLayout"
			class="{headerActions} lg:flex-row-reverse"
			use:enhance={() => {
				saving = true;
				failed = false;
				const sent = draft;
				return async ({ result, update }) => {
					// Such as the sign-in page, once the session is over.
					if (result.type === 'redirect') return update();
					saving = false;
					// Applied here rather than by reloading the page: no figure on it has changed.
					if (result.type === 'success') onsaved(sent);
					else failed = true;
				};
			}}
		>
			<input type="hidden" name="layout" value={JSON.stringify(draft)} />
			<Button type="submit" class={headerAction} loading={saving} busyLabel={m.common_save()}>
				{m.common_save()}
			</Button>
			<div class={headerActionPair}>
				{#if stacked}
					<Button
						variant="secondary"
						class="h-11 lg:h-auto"
						disabled={saving}
						onclick={restoreDefault}
					>
						{m.layout_default()}
					</Button>
				{/if}
				<Button variant="secondary" class="h-11 lg:h-auto" disabled={saving} onclick={oncancel}>
					{m.common_cancel()}
				</Button>
			</div>
			{#if !stacked}
				<Tooltip label={m.layout_default()} side="below">
					<IconButton
						label={m.layout_default()}
						disabled={saving}
						softDisabled={atDefault}
						aria-describedby={atDefault ? 'layout-default' : undefined}
						class={atDefault ? 'opacity-40' : ''}
						onclick={restoreDefault}
					>
						<Icon name="reset" class="h-5 w-5" />
					</IconButton>
				</Tooltip>
				<span id="layout-default" class="sr-only">{m.layout_is_default()}</span>
				{#if !adding}
					<span bind:this={opener} class="flex">
						<Button variant="secondary" disabled={saving} onclick={() => (adding = true)}>
							<span class="flex items-center gap-2 whitespace-nowrap">
								<Icon name="add" class="h-4 w-4" />
								{m.layout_add_block()}
								{#if draft.hidden.length > 0}
									<Badge tone="count">{draft.hidden.length}</Badge>
								{/if}
							</span>
						</Button>
					</span>
				{/if}
			{/if}
		</form>
	</div>

	{#if failed}
		<div class="mt-4">
			<AlertBanner variant="error">{m.layout_save_failed()}</AlertBanner>
		</div>
	{/if}

	<p class="sr-only" aria-live="polite">{announced}</p>

	<div inert={saving}>
		{#if stacked}
			<BlockList {page} {blocks} {announce} layout={draft} onchange={change} />
		{:else}
			<BlockCanvas
				{page}
				{tiles}
				{blocks}
				{lead}
				{block}
				{announce}
				{full}
				room={full - given}
				hidden={draft.hidden}
				bind:adding
				onmoved={moved}
				onhide={(name) => change(page.hideBlock(draft, name))}
			/>
		{/if}
	</div>
</div>
