<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { resolve } from '$app/paths';
	import TransferPairsBand from './TransferPairsBand.svelte';

	type Band = ComponentProps<typeof TransferPairsBand>;
	interface Proposals {
		pairs: Band['pairs'];
		total: number;
		ambiguousCount: number;
	}

	/** So that filters pressed in a row ask once: one answer takes over a second to work out. */
	const ASK_AFTER_MS = 250;

	let {
		proposals,
		visit,
		count = $bindable(0),
		formatAmount,
		formatDate
	}: {
		/** What came with the page, or null when it is to be asked for after it (#1917). */
		proposals: Proposals | null;
		/** What the page loaded: another one means the proposals may have changed. */
		visit: unknown;
		/** How many are proposed, for a line that says so elsewhere. */
		count?: number;
	} & Pick<Band, 'formatAmount' | 'formatDate'> = $props();

	// The last answer stays until the next one is in, so the band does not blink; nothing can be
	// linked from it meanwhile. An answer that fails hides it: its pairs may be linked already.
	let late = $state.raw<Proposals | null>(null);
	let waiting = $state(false);

	$effect(() => {
		void visit;
		if (proposals) {
			late = null;
			return;
		}
		waiting = true;
		const asking = new AbortController();
		const timer = setTimeout(async () => {
			let answer: Proposals | null = null;
			try {
				const response = await fetch(resolve('/transactions/transfer-pairs'), {
					signal: asking.signal
				});
				if (response.ok) answer = await response.json();
			} catch {
				// No proposals, and the page works without them: the next visit asks again.
			}
			if (asking.signal.aborted) return;
			late = answer;
			waiting = false;
		}, ASK_AFTER_MS);
		return () => {
			clearTimeout(timer);
			asking.abort();
		};
	});

	const shown = $derived(proposals ?? late);
	$effect(() => {
		count = shown?.pairs.length ? shown.total : 0;
	});
</script>

{#if shown}
	<TransferPairsBand
		pairs={shown.pairs}
		total={shown.total}
		ambiguousCount={shown.ambiguousCount}
		waiting={!proposals && waiting}
		{formatAmount}
		{formatDate}
	/>
{/if}
