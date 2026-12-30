<script lang="ts">
	import { beforeNavigate } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { fly } from 'svelte/transition';
	import { createDelayedFlag } from '$lib/delayedFlag.svelte';
	import { easeIn, easeOut, MOTION, motionDuration } from '$lib/motion';
	import { connection, leaves } from '$lib/navigation/pageConnection.svelte';
	import * as m from '$lib/paraglide/messages';
	import Spinner from './ui/Spinner.svelte';
	import TapLink from './ui/TapLink.svelte';

	/** The connection dropped during a page change (#1881). A cut shorter than 300 ms says nothing. */
	const notice = createDelayedFlag();
	$effect(() => notice.set(connection.phase !== 'up'));
	$effect(() => notice.destroy);

	$effect(() => {
		if (navigating.to) connection.begins();
	});
	$effect(() => {
		void navigating.to;
		void page.url.href;
		connection.sync();
	});

	beforeNavigate(leaves);

	let pill = $state<HTMLElement>();
	/** A press that acts on this page. A link is a page change, which `beforeNavigate` sees. */
	function pressed({ target }: MouseEvent) {
		if (!(target instanceof Element) || pill?.contains(target)) return;
		if (
			target.closest('button, input, select, label, summary, [role="option"], [role^="menuitem"]')
		) {
			connection.forgetNext();
		}
	}

	const stopped = $derived(connection.phase === 'stopped');
</script>

<svelte:window
	ononline={connection.retry}
	oninputcapture={connection.forgetNext}
	onsubmitcapture={connection.forgetNext}
	ondropcapture={connection.forgetNext}
	onclickcapture={pressed}
/>
<svelte:document
	onvisibilitychange={() => document.visibilityState === 'visible' && connection.retry()}
/>

<!--
	Always there, so that a screen reader hears its text change. Above the dialogs, which refresh too.
	On a phone it sits over the tab bar, where it hides neither the header nor the title.
-->
<div
	aria-live="polite"
	class="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+7.25rem)] z-[60] flex justify-center px-4 lg:top-3 lg:bottom-auto"
>
	{#if notice.shown}
		<div
			bind:this={pill}
			class="pointer-events-auto flex min-h-11 items-center gap-2.5 rounded-full border border-border bg-surface px-4 text-sm font-medium text-ink shadow-lg"
			in:fly={{ y: -8, duration: motionDuration(MOTION.popoverInMs), easing: easeOut }}
			out:fly={{ y: -8, duration: motionDuration(MOTION.popoverOutMs), easing: easeIn }}
		>
			{#if stopped}
				{m.connection_lost()}
				<TapLink onclick={connection.retry}>{m.common_retry()}</TapLink>
			{:else}
				<Spinner class="shrink-0 text-muted" />
				{m.connection_lost_retrying()}
			{/if}
		</div>
	{/if}
</div>
