<script lang="ts">
	import * as m from '$lib/paraglide/messages';

	/** Its terms ask for these words, in English and in sight, wherever its data is (#1955). */
	let { class: extraClass = '' }: { class?: string } = $props();
</script>

<p class="text-xs text-zinc-500 {extraClass}">
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
	<a
		href="https://www.coingecko.com"
		target="_blank"
		rel="noreferrer"
		lang="en"
		class="inline-flex min-h-11 items-center rounded-xl underline underline-offset-4 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
	>
		Powered by CoinGecko
		<span class="sr-only" lang="">{m.common_opens_new_tab()}</span>
	</a>
</p>
