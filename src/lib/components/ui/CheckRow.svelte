<script lang="ts">
	import type { Snippet } from 'svelte';
	import { pressable } from '$lib/press';
	import { pressNeutral, pressTransition, transitionHover } from '$lib/styles';
	import CheckMark from './CheckMark.svelte';

	/**
	 * One row to keep or leave out (DESIGN.md, « A list to accept or leave out is rows, not boxes »).
	 * The whole row is the target; the native box stays for the form and the screen reader, drawn as a
	 * round check at the thumb's side.
	 */
	let {
		name,
		value,
		checked,
		onchange,
		disabled = false,
		first = false,
		class: extraClass = '',
		children
	}: {
		name: string;
		value: string;
		checked: boolean;
		onchange: (checked: boolean) => void;
		/** Kept, and not the member's to leave out. */
		disabled?: boolean;
		/** The check before the words, where the end of the row holds something else. */
		first?: boolean;
		class?: string;
		children: Snippet;
	} = $props();

	// The check is drawn when pressed, and simply there when the row opens already kept.
	let pressed = $state(false);
</script>

{#snippet mark()}
	<CheckMark {checked} {disabled} draw={pressed} />
{/snippet}

<label
	use:pressable
	class="relative -mx-3 flex {disabled
		? ''
		: 'cursor-pointer'} items-center rounded-xl px-3 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-zinc-400 {transitionHover} {pressTransition} {disabled
		? ''
		: pressNeutral} {extraClass}"
>
	<input
		type="checkbox"
		{name}
		{value}
		{checked}
		{disabled}
		onchange={(event) => {
			pressed = true;
			onchange(event.currentTarget.checked);
		}}
		class="sr-only scroll-mb-24"
	/>
	{#if first}{@render mark()}{/if}
	{@render children()}
	{#if !first}{@render mark()}{/if}
</label>
