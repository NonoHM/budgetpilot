<script lang="ts">
	import { untrack } from 'svelte';
	import { chromeFor } from '$lib/domain/appChrome';
	import { navColumnCookie, navGroupsCookie, type NavGroup } from '$lib/domain/navColumn';
	import { navSectionFor } from '$lib/domain/navSection';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { fadeInPage } from '$lib/motion';
	import { readAccessAgain, setAssistantOpener } from '$lib/assistant/access';
	import { createConversation } from '$lib/assistant/conversation.svelte';
	import AppHeader from '$lib/components/AppHeader.svelte';
	import Assistant from '$lib/components/assistant/Assistant.svelte';
	import ConnectionNotice from '$lib/components/ConnectionNotice.svelte';
	import SearchDialog from '$lib/components/SearchDialog.svelte';
	import OriginMismatchProbe from '$lib/components/OriginMismatchProbe.svelte';
	import { transitionColumn } from '$lib/styles';
	import './layout.css';
	import * as m from '$lib/paraglide/messages';
	import type { LayoutData } from './$types';

	let { children, data }: { children: import('svelte').Snippet; data: LayoutData } = $props();

	let mainContent = $state<HTMLElement>();

	// Another page only: a filter or a selected row changes the query and must not blink the screen.
	afterNavigate(({ from, to }) => {
		if (!mainContent || !from || from.url.pathname === to?.url.pathname) return;
		fadeInPage(mainContent);
	});

	const active = $derived(navSectionFor(page.url.pathname));

	// Once pressed, this tab's own choice wins over `data`: a link hovered before the press has
	// already preloaded the old cookie's answer.
	let chosenCollapsed = $state<boolean>();
	// An open assistant takes its width from the navigation column, until that one is pressed.
	let assistantOpen = $state(false);
	let assistantFolds = $derived(assistantOpen && chromeFor(page.url.pathname) === 'full');
	const navCollapsed = $derived(assistantFolds || (chosenCollapsed ?? data.navCollapsed ?? false));

	function toggleNav(): void {
		chosenCollapsed = !navCollapsed;
		assistantFolds = false;
		document.cookie = navColumnCookie(chosenCollapsed, location.protocol === 'https:');
	}

	let chosenFolded = $state<NavGroup[]>();
	const navFolded = $derived(chosenFolded ?? data.navFolded ?? []);

	function foldNav(group: NavGroup): void {
		chosenFolded = navFolded.includes(group)
			? navFolded.filter((other) => other !== group)
			: [...navFolded, group];
		document.cookie = navGroupsCookie(chosenFolded, location.protocol === 'https:');
	}

	let searching = $state(false);

	// Kept here, so that an answer still comes while another page opens.
	const conversation = createConversation({
		host: () => data.assistant?.host ?? null,
		onAccessChanged: () => void readAccessAgain()
	});
	let assistant = $state<Assistant>();
	const openAssistant = (question?: string) => void assistant?.openWith(question);
	setAssistantOpener(() => openAssistant());
	// Another member can sign in from another tab: what this one asked goes with them.
	let asking = untrack(() => data.user?.email);
	$effect(() => {
		if (data.user?.email === asking) return;
		asking = data.user?.email;
		untrack(conversation.clear);
		assistantOpen = false;
	});

	// Streamed after the page. The last number stays until the next one is in, so it does not blink
	// at each navigation, and an answer overtaken by a newer one is dropped.
	let alertCount = $state(0);
	$effect(() => {
		let latest = true;
		if (!data.user) alertCount = 0;
		void data.alertCount?.then((count) => {
			if (latest) alertCount = count;
		});
		return () => {
			latest = false;
		};
	});

	/**
	 * How much chrome this route carries. The rule, its three states and the measured reason for
	 * each live in `$lib/domain/appChrome` — it has been wrong in both directions on
	 * `/import/columns` and deserved a name and a test rather than two arrays here.
	 */
	const chrome = $derived(chromeFor(page.url.pathname));
	const chromeless = $derived(chrome === 'none');
	const desktopChromeOnly = $derived(chrome === 'desktop');
	/** Open while the choice changes, it stays to say so. */
	const assistantAccess = $derived(
		chrome !== 'full' || !data.user
			? undefined
			: (data.assistant ?? (assistantOpen ? { state: 'off' as const, host: null } : undefined))
	);
	const bubble = $derived(assistantAccess !== undefined && assistantAccess.state !== 'off');
</script>

<div
	data-assistant-open={assistantAccess && assistantOpen ? '' : undefined}
	class="min-h-screen bg-zinc-50 text-zinc-950 {data.user && !chromeless && !desktopChromeOnly
		? `pb-[calc(env(safe-area-inset-bottom)+8rem)] ${bubble ? 'lg:pb-16' : 'lg:pb-0'}`
		: ''} {data.user && !chromeless
		? `${transitionColumn} ${navCollapsed ? 'lg:pl-16' : 'lg:pl-60'} ${assistantAccess && assistantOpen ? 'lg:pr-[22.5rem]' : ''}`
		: ''} {data.user && desktopChromeOnly
		? 'lg:flex lg:h-screen lg:flex-col lg:overflow-hidden'
		: ''}"
>
	{#if data.user && desktopChromeOnly}
		<!--
			Desktop chrome only. The wrapper is what keeps `AppNav`'s fixed bottom bar out of the
			tree below `lg`: `display: none` on an ancestor removes a fixed descendant too, which a
			`lg:hidden` on the bar alone would not guarantee against a future change to it.
		-->
		<div class="hidden lg:block">
			<a
				href="#main-content"
				class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-inverse focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-on-inverse focus:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
			>
				{m.skip_to_main_content()}
			</a>
			<AppHeader
				{active}
				userEmail={data.user.email}
				userName={data.user.name}
				isAdmin={data.user.role === 'ADMIN'}
				collapsed={navCollapsed}
				ontoggle={toggleNav}
				folded={navFolded}
				onfold={foldNav}
				onsearch={() => (searching = true)}
				{alertCount}
			/>
		</div>
	{/if}
	{#if data.user && !chromeless && !desktopChromeOnly}
		<a
			href="#main-content"
			class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-inverse focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-on-inverse focus:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
		>
			{m.skip_to_main_content()}
		</a>
		<AppHeader
			{active}
			userEmail={data.user.email}
			userName={data.user.name}
			isAdmin={data.user.role === 'ADMIN'}
			collapsed={navCollapsed}
			ontoggle={toggleNav}
			folded={navFolded}
			onfold={foldNav}
			onsearch={() => (searching = true)}
			{alertCount}
			{bubble}
		/>
	{/if}
	{#if assistantAccess}
		<Assistant
			bind:this={assistant}
			bind:open={assistantOpen}
			access={assistantAccess}
			{conversation}
		/>
	{/if}
	{#if data.user && !chromeless}
		<SearchDialog
			bind:open={searching}
			isAdmin={data.user.role === 'ADMIN'}
			hasAssistant={data.assistant !== undefined}
			onask={bubble ? openAssistant : undefined}
		/>
	{/if}
	<!--
		`lg:min-h-0 lg:flex-1` on the desktop-chrome-only route, and the pair is load-bearing.

		The designation screen sizes its own frame with `h-full`, which resolves against this
		element. Under `min-h-screen` alone that is the WHOLE viewport, so adding an 87 px header
		pushed the frame 87 px past the fold and the page scrolled by exactly the header's height —
		the same overflow `/imports/<id>/columns` has always had. Making this a flex child of a
		`h-screen` column gives `h-full` the REMAINING space instead, with no measured constant to
		go stale. `min-h-0` is what lets it shrink: a flex item's automatic minimum is its content,
		and without it the frame pushes the column open again.
	-->
	<div
		bind:this={mainContent}
		id="main-content"
		tabindex="-1"
		class="outline-none {data.user && desktopChromeOnly ? 'lg:min-h-0 lg:flex-1' : ''}"
	>
		{@render children()}
	</div>
	<!--
		Renders nothing. It makes the one comparison the server cannot: whether the origin the
		browser is on is the origin SvelteKit will compare its Origin header against on the next
		form submission. Diagnostic, never a control — see the component.
	-->
	<OriginMismatchProbe />
	<ConnectionNotice />
</div>
