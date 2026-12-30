<script lang="ts" generics="Key extends string">
	import { Popover } from 'bits-ui';
	import { tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import {
		atRest,
		hideColumn,
		restingColumns,
		showColumn,
		stepColumn,
		type ColumnRules
	} from '$lib/domain/tableColumns';
	import { MOTION, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { popoverMotion, transitionHover } from '$lib/styles';
	import CheckRow from './CheckRow.svelte';
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';

	/**
	 * The columns of a `DataTable`: which ones show, and in what order (#1879). Its buttons are the
	 * way without dragging that WCAG 2.2, 2.5.7 asks for. The screen owns the choice.
	 */
	let {
		rules,
		labels,
		shown,
		fits = () => true,
		onchange
	}: {
		rules: ColumnRules<Key>;
		labels: Record<Key, string>;
		shown: readonly Key[];
		/** Whether a column chosen is on screen: the table may have no room for it. */
		fits?: (key: Key) => boolean;
		onchange: (shown: Key[]) => void;
	} = $props();

	const hidden = $derived(rules.all.filter((key) => !shown.includes(key)));
	let list = $state<HTMLUListElement>();
	let slides = $state(true);
	let said = $state('');
	let open = $state(false);
	let aside = $state.raw<readonly Key[]>([]);
	const measure = () => (aside = open ? shown.filter((key) => !fits(key)) : []);
	$effect(() => void measure());

	/** One Escape closes the menu alone, not the panel open beside the table (as `Select`). */
	function handleKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !open) return;
		event.preventDefault();
		event.stopPropagation();
		open = false;
	}

	/** A row that changes place leaves the page for an instant, and the focus with it. */
	async function apply(next: Key[], selector: string, byKey: boolean) {
		slides = !byKey;
		onchange(next);
		await tick();
		list?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: byKey ? undefined : true });
	}

	function step(key: Key, by: -1 | 1, byKey: boolean) {
		const next = stepColumn(shown, key, by);
		if (!next) return;
		said = m.layout_status({
			name: labels[key],
			state: m.layout_place({ position: next.indexOf(key) + 1, count: next.length })
		});
		void apply(next, `[data-column="${key}"] [data-by="${by}"] button`, byKey);
	}

	function restore(event: MouseEvent) {
		said = m.table_columns_restored();
		void apply(restingColumns(rules), 'input:enabled', event.detail === 0);
	}
</script>

<svelte:window onresize={open ? measure : undefined} />

<Popover.Root bind:open onOpenChange={() => (said = '')}>
	<Popover.Trigger
		onkeydown={handleKeydown}
		class="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium text-zinc-700 hover:bg-surface-hover hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none data-[state=open]:bg-surface-hover data-[state=open]:text-zinc-900 {transitionHover}"
	>
		<Icon name="columns" class="h-4 w-4" />
		{m.table_columns()}
	</Popover.Trigger>
	<Popover.Portal>
		<Popover.Content
			align="end"
			sideOffset={4}
			collisionPadding={8}
			aria-label={m.table_columns()}
			onkeydown={handleKeydown}
			class="z-50 max-h-(--bits-popover-content-available-height) w-72 origin-(--bits-popover-content-transform-origin) overflow-y-auto rounded-xl border border-zinc-200 bg-white p-2 shadow-lg {popoverMotion}"
		>
			<ul bind:this={list}>
				{#each [...shown, ...hidden] as key, at (key)}
					{@const on = at < shown.length}
					<li
						data-column={key}
						animate:flip={{ duration: slides ? motionDuration(MOTION.pillMs) : 0 }}
						class="flex items-center {at === shown.length
							? 'mt-1 border-t border-zinc-100 pt-1'
							: ''}"
					>
						<CheckRow
							first
							name="column"
							value={key}
							checked={on}
							disabled={rules.fixed.includes(key)}
							onchange={(checked) =>
								void apply(
									checked ? showColumn(shown, key, rules) : hideColumn(shown, key, rules),
									`[data-column="${key}"] input`,
									false
								)}
							class="mx-0! min-h-11 min-w-0 flex-1 gap-3 px-2! text-sm {on
								? 'text-zinc-900'
								: 'text-zinc-600'}"
						>
							<span class="min-w-0">
								<span class="block truncate">{labels[key]}</span>
								{#if aside.includes(key)}
									<span class="block truncate text-xs text-zinc-500">
										{m.table_columns_aside()}
									</span>
								{/if}
							</span>
						</CheckRow>
						{#if on}
							{#each [-1, 1] as const as by (by)}
								{@const stuck = !stepColumn(shown, key, by)}
								<span data-by={by} class="flex">
									<IconButton
										label={(by < 0 ? m.layout_up : m.layout_down)({ name: labels[key] })}
										softDisabled={stuck}
										aria-describedby={stuck ? `column-place-${key}` : undefined}
										class={stuck ? 'opacity-40' : ''}
										onclick={(event) => step(key, by, event.detail === 0)}
									>
										<Icon name={by < 0 ? 'arrow-up' : 'arrow-down'} class="h-4 w-4" />
									</IconButton>
								</span>
							{/each}
							<span id="column-place-{key}" class="sr-only">
								{m.layout_place({ position: at + 1, count: shown.length })}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
			{#if !atRest(shown, rules)}
				<div class="mt-1 border-t border-zinc-100 pt-1">
					<button
						type="button"
						class="flex h-11 w-full items-center gap-3 rounded-xl px-2 text-left text-sm font-medium text-zinc-600 hover:bg-surface-hover hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset {transitionHover}"
						onclick={restore}
					>
						{m.table_columns_restore()}
					</button>
				</div>
			{/if}
			<!-- `aria-live` without a role: the page reads its own `status` lines by role. -->
			<p aria-live="polite" class="sr-only">{said}</p>
		</Popover.Content>
	</Popover.Portal>
</Popover.Root>
