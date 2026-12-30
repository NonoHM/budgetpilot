<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { shortcutLabel } from '$lib/domain/shortcut';
	import { transitionHover } from '$lib/styles';
	import Icon from './ui/Icon.svelte';
	import Tooltip from './ui/Tooltip.svelte';

	// Opens the general search (#1875): a row shaped like a field in the open column, the magnifier
	// alone in the collapsed one and in the phone's header.
	let {
		onsearch,
		mac = false,
		compact = false,
		phone = false
	}: { onsearch: () => void; mac?: boolean; compact?: boolean; phone?: boolean } = $props();

	const alone = $derived(compact || phone);
	const keys = $derived(shortcutLabel('K', mac));
</script>

<Tooltip
	label={m.search_label()}
	shortcut={phone ? undefined : keys}
	side="right"
	wrapperClass="block"
	disabled={!compact}
>
	<button
		type="button"
		aria-label={alone ? m.search_label() : undefined}
		aria-haspopup="dialog"
		aria-keyshortcuts={phone ? undefined : mac ? 'Meta+K' : 'Control+K'}
		onclick={onsearch}
		class="flex items-center gap-3 text-sm {phone
			? 'h-11 w-11 justify-center rounded-full text-zinc-600'
			: `h-10 w-full rounded-lg border border-border px-[9px] text-muted ${compact ? 'overflow-hidden' : ''}`} {transitionHover} hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
	>
		<Icon name="search" class="h-5 w-5 shrink-0" />
		{#if !alone}
			<span class="flex-1 truncate text-left">{m.search_label()}</span>
			<!-- Announced through `aria-keyshortcuts`. -->
			<kbd class="font-sans text-xs" aria-hidden="true">{keys}</kbd>
		{/if}
	</button>
</Tooltip>
