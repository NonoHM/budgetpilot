<script lang="ts" module>
	export interface OptionRow {
		value: string;
		label: string;
		/** The few words that tell this choice from the others. */
		hint: string;
	}
</script>

<script lang="ts">
	import { pressable } from '$lib/press';
	import { pressNeutral, pressTransition, transitionHover } from '$lib/styles';
	import Collapsible from './Collapsible.svelte';
	import Icon from './Icon.svelte';

	/**
	 * ONE choice among a few, one row each (DESIGN.md, « Rows to choose from »). `CheckRow` is its
	 * sibling for keeping several. Native radios, so the arrow keys and the form work as everywhere.
	 */
	let {
		legend,
		name,
		options,
		more = [],
		moreLabel = '',
		value = $bindable(),
		autofocus = false
	}: {
		/** Read by screen readers only. */
		legend: string;
		name: string;
		options: readonly OptionRow[];
		/** The rarer choices, folded under one last row that names them, or the one chosen among them. */
		more?: readonly OptionRow[];
		moreLabel?: string;
		value: string;
		/** The dialog this is in opens on the chosen row (`focusFirst`). */
		autofocus?: boolean;
	} = $props();

	// The check is drawn under a finger or a mouse, and simply there on opening and with the arrow keys.
	let pressed = $state(false);
	const chosenBelow = $derived(more.find((option) => option.value === value));
	// Open on a choice kept from last time, then as it was left: choosing above folds nothing.
	let open = $state(false);
	$effect.pre(() => {
		if (chosenBelow) open = true;
	});
</script>

{#snippet row(option: OptionRow)}
	<label
		use:pressable
		onpointerdown={() => (pressed = true)}
		class="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 text-left text-sm hover:bg-zinc-50 has-checked:bg-zinc-100 has-focus-visible:ring-2 has-focus-visible:ring-zinc-900 has-focus-visible:ring-inset {transitionHover} {pressTransition} {pressNeutral}"
	>
		<input
			type="radio"
			{name}
			value={option.value}
			bind:group={value}
			data-autofocus={autofocus && option.value === value ? '' : undefined}
			onkeydown={() => (pressed = false)}
			class="sr-only"
		/>
		<span class="w-14 shrink-0 font-semibold text-zinc-950">{option.label}</span>
		<span class="min-w-0 flex-1 text-zinc-600">{option.hint}</span>
		<span class="size-4 shrink-0 text-zinc-950">
			{#if option.value === value}<Icon name="check" draw={pressed} />{/if}
		</span>
	</label>
{/snippet}

<fieldset>
	<legend class="sr-only">{legend}</legend>
	<div class="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200">
		{#each options as option (option.value)}{@render row(option)}{/each}
		{#if more.length > 0}
			<div>
				<Collapsible
					label={moreLabel}
					value={chosenBelow?.label ?? more.map(({ label }) => label).join(', ')}
					{open}
					ontoggle={() => (open = !open)}
					class="rounded-none! px-3.5 hover:bg-zinc-50 {transitionHover}"
				>
					<div class="divide-y divide-zinc-200 border-t border-zinc-200">
						{#each more as option (option.value)}{@render row(option)}{/each}
					</div>
				</Collapsible>
			</div>
		{/if}
	</div>
</fieldset>
