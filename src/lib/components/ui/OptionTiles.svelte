<script lang="ts" generics="T extends string">
	import type { Snippet } from 'svelte';
	import { pressable } from '$lib/press';
	import { pressNeutral, pressTransition, transitionHover } from '$lib/styles';

	/**
	 * ONE choice among a few that are told apart by a picture: a tile each, the picture above its name.
	 * `OptionRows` is its sibling for choices told apart by words. Native radios, so the arrow keys work.
	 */
	let {
		legend,
		name,
		options,
		value,
		onchange,
		picture,
		class: columns = 'grid-cols-3'
	}: {
		legend: string;
		name: string;
		options: readonly { value: T; label: string }[];
		value: T;
		onchange: (value: T) => void;
		/** Decorative: the name under it is what is read out. */
		picture: Snippet<[T]>;
		class?: string;
	} = $props();
</script>

<fieldset class="min-w-0">
	<legend class="mb-2 text-sm font-medium text-zinc-900">{legend}</legend>
	<div class={['grid gap-2', columns]}>
		{#each options as option (option.value)}
			<label
				use:pressable
				class="relative flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-1 pt-2.5 pb-2 text-center hover:border-zinc-300 hover:bg-zinc-50 has-checked:border-zinc-900 has-checked:ring-1 has-checked:ring-zinc-900 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-zinc-900 has-disabled:cursor-not-allowed has-disabled:opacity-60 {transitionHover} {pressTransition} {pressNeutral}"
			>
				<input
					type="radio"
					{name}
					value={option.value}
					checked={option.value === value}
					onchange={() => onchange(option.value)}
					class="sr-only"
				/>
				<span class="flex h-10 w-full items-center justify-center" aria-hidden="true">
					{@render picture(option.value)}
				</span>
				<span class="max-w-full truncate text-xs text-zinc-700">{option.label}</span>
			</label>
		{/each}
	</div>
</fieldset>
