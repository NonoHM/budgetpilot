<script lang="ts">
	import type { Snippet } from 'svelte';
	import BrandLink from './BrandLink.svelte';
	import MonthRibbon from './MonthRibbon.svelte';
	import TickField from './TickField.svelte';
	import * as m from '$lib/paraglide/messages';

	// Frame shared by login / register / verify-totp / force-password-change: the form alone on a
	// phone, beside an ink panel from `lg`. `play` draws the panel's ribbon on arrival; leave it off
	// on a page the reader is sent back to, a refused form included.
	let {
		title,
		children,
		play = false
	}: { title?: Snippet; children: Snippet; play?: boolean } = $props();
</script>

<main
	class="relative isolate flex min-h-screen items-center justify-center bg-zinc-50 px-4 py-10 text-zinc-950"
>
	<TickField />
	<div
		class="w-full max-w-md rounded-3xl border border-zinc-200 bg-white p-6 sm:p-8 lg:grid lg:max-w-[61rem] lg:grid-cols-[28rem_minmax(0,1fr)] lg:p-2"
	>
		<!-- The ink card's ground, its content under the dark theme's tokens in both themes (DESIGN.md). -->
		<div data-panel class="hidden min-h-[38rem] overflow-hidden rounded-2xl bg-hero lg:grid">
			<div data-theme="dark" class="flex min-w-0 flex-col justify-between text-zinc-950">
				<div class="px-8 pt-8"><BrandLink /></div>
				<MonthRibbon {play} />
				<div class="px-8 pb-8">
					<p class="font-heading text-[2rem] leading-tight font-bold text-balance">
						{m.auth_panel_title()}
					</p>
					<p class="mt-2 text-sm text-zinc-500">{m.auth_panel_caption()}</p>
				</div>
			</div>
		</div>
		<div class="lg:m-auto lg:w-full lg:max-w-96 lg:px-4 lg:py-10">
			<div class="lg:hidden"><BrandLink /></div>
			{#if title}
				<div class="mt-8 lg:mt-0">
					{@render title()}
				</div>
			{/if}
			<!-- A field is never wider than the card, whatever the size of the text. -->
			<div class="mt-6 [&_form]:grid-cols-1 [&_input]:min-w-0 [&_label]:grid-cols-1">
				{@render children()}
			</div>
		</div>
	</div>
</main>
