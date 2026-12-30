<script lang="ts">
	import { pressable } from '$lib/press';
	import { pressSurface, pressTransition, transitionHover } from '$lib/styles';
	import Icon from './Icon.svelte';
	import * as m from '$lib/paraglide/messages';

	/**
	 * What follows the first rows of a list (`SUMMARY_ROWS`): a link to the page that holds them all,
	 * or, without `href`, a button that shows the others in place. The caller renders it only when
	 * rows are left out. `foot` makes it the last strip of a card.
	 */
	let {
		count,
		href,
		all = $bindable(false),
		controls,
		foot = false,
		class: extraClass = ''
	}: {
		/** Every row, as text: it may end in « + ». */
		count: number | string;
		href?: string;
		all?: boolean;
		/** The id of the list the button opens. */
		controls?: string;
		foot?: boolean;
		class?: string;
	} = $props();

	const look = $derived(
		`flex min-h-12 w-full items-center justify-center gap-1 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset ${foot ? 'border-t border-zinc-100' : 'rounded-lg'} ${transitionHover} ${pressTransition} ${pressSurface} ${extraClass}`
	);
</script>

{#if href}
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the caller resolves it -->
	<a use:pressable {href} class={look}>
		{m.common_see_all({ count })}
		<Icon name="chevron-right" class="h-4 w-4 rtl:-scale-x-100" />
	</a>
{:else}
	<button
		use:pressable
		type="button"
		class={look}
		aria-expanded={all}
		aria-controls={controls}
		onclick={() => (all = !all)}
	>
		{all ? m.common_see_less() : m.common_see_all({ count })}
		<Icon
			name="chevron-down"
			class="h-4 w-4 transition-transform duration-150 motion-reduce:transition-none {all
				? 'rotate-180'
				: ''}"
		/>
	</button>
{/if}
