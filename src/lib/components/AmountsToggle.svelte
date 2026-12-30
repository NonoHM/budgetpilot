<script lang="ts">
	import { amountsHidden, readAmountsChoice, toggleAmounts } from '$lib/money/amountsHidden.svelte';
	import * as m from '$lib/paraglide/messages';
	import { transitionHover } from '$lib/styles';
	import EyeIcon from './ui/EyeIcon.svelte';
	import Tooltip from './ui/Tooltip.svelte';

	// Hides every amount, or shows them again (#1826): a row of the open column, or the eye alone in
	// the collapsed column and in the phone's header, beside the bell. Named by what it does next, as
	// the column's own toggle.
	let { compact = false }: { compact?: boolean } = $props();

	const hidden = $derived(amountsHidden());
	const label = $derived(hidden ? m.nav_amounts_show() : m.nav_amounts_hide());
	// Said after a press only: a page that opens masked announces nothing.
	let announced = $state('');

	function press(): void {
		toggleAmounts();
		announced = amountsHidden() ? m.nav_amounts_hidden_status() : m.nav_amounts_shown_status();
	}
</script>

<!-- The other tab may have been the one to hide them. -->
<svelte:document
	onvisibilitychange={() => {
		if (!document.hidden) readAmountsChoice();
	}}
/>

<Tooltip {label} side={compact ? 'right' : 'below'} wrapperClass="block" disabled={!compact}>
	<button
		type="button"
		aria-label={compact ? label : undefined}
		onclick={press}
		class="flex items-center gap-3 text-sm font-medium text-zinc-600 {compact
			? 'h-11 w-11 justify-center rounded-full lg:h-10 lg:w-10 lg:rounded-md'
			: 'h-10 w-full rounded-md px-2.5'} {transitionHover} hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
	>
		<EyeIcon crossed={!hidden} class="h-5 w-5 shrink-0" />
		{#if !compact}<span class="truncate">{label}</span>{/if}
	</button>
</Tooltip>
<!-- Not `role="status"`: this sits on every page, beside the regions that report an action. -->
<span class="sr-only" aria-live="polite">{announced}</span>
