<script lang="ts">
	import type { Snippet } from 'svelte';
	import { DropdownMenu } from 'bits-ui';
	import Menu from '$lib/components/ui/DropdownMenu.svelte';
	import { pressable } from '$lib/press';
	import { cardBase, menuItem, pressSurface, pressTransition, transitionHover } from '$lib/styles';

	// Generic mobile replacement for a table row (< lg). Primary content is always visible (the
	// columns you'd scan in a table); the row's actions sit in one « ⋮ » menu at the top right
	// (#1295), and details are reached by navigating to `href`.
	type MenuItem = { label: string; onSelect: () => void; danger?: boolean };
	let {
		active = false,
		href,
		linkId,
		menuLabel,
		menuItems = [],
		children
	}: {
		/**
		 * Marks this card as the currently open one.
		 *
		 * It carries BOTH halves of that state, and the pairing is the point: the tinted fill plus
		 * inset ring for sighted users, and `aria-current="true"` on the link for everyone else. The
		 * visual half shipped alone at first, so the desktop table announced its selected row and the
		 * mobile list announced nothing — the "wired on one surface, silently missing on the other"
		 * shape this repo has been caught by more than once. Anything added to this state belongs
		 * here, on the one component, rather than at a call site.
		 *
		 * `aria-current` rather than `aria-selected` for the same reason as the desktop row: choosing
		 * a card is a navigation, and `aria-selected` is only supported inside a grid/listbox/tablist.
		 */
		active?: boolean;
		href?: string;
		// DOM id forwarded to the <a> so a caller can programmatically refocus the
		// row (e.g. transactions' mobile sheet restores focus to its opener row,
		// since navigation-driven opens lose the pre-open focus to <body>).
		linkId?: string;
		/** The menu button's accessible name, unique per row (« Actions for {name} »). */
		menuLabel?: string;
		menuItems?: MenuItem[];
		children: Snippet;
	} = $props();
</script>

<!-- Focus rings are inset: the overflow-hidden wrapper (needed so hover/press
     backgrounds respect the card radius) would clip a default outline or an
     offset ring drawn outside the focused element. -->
<div
	class="relative overflow-hidden {cardBase} {active
		? 'bg-zinc-50 ring-1 ring-zinc-900/10 ring-inset'
		: ''}"
>
	{#if href}
		<!-- generic reusable component: `href` is an arbitrary caller-supplied string (internal route
		or external URL), not statically known here; the caller is responsible for resolving it -->
		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<!--
			The ROW presses, full width, in zinc-100 (Planche 5a). zinc-50 was tried and set aside: at
			2% difference it is not perceptible in daylight on a phone screen, which is the surface
			this state exists for.

			`pressSurface` rather than `pressNeutral`: this is a container whose children carry their
			own colours, and forcing an inherited zinc-900 would say something about the text rather
			than about the press. `active:bg-zinc-100` stays as the keyboard-activation fallback,
			which `:active` still covers and a pointer action does not.
		-->
		<a
			use:pressable
			{href}
			id={linkId}
			aria-current={active ? 'true' : undefined}
			class="block p-4 {menuItems.length
				? 'pr-12'
				: ''} hover:bg-zinc-50 active:bg-zinc-100 {transitionHover} {pressTransition} {pressSurface} focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset"
		>
			{@render children()}
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{:else}
		<div class="p-4 {menuItems.length ? 'pr-12' : ''}">
			{@render children()}
		</div>
	{/if}

	<!-- A sibling of the link, never inside it: a button in an <a> is nested-interactive. -->
	{#if menuItems.length && menuLabel}
		<div class="absolute top-1 right-1">
			<Menu
				triggerAriaLabel={menuLabel}
				triggerClass="inline-flex h-11 w-11 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
				contentClass="w-44"
			>
				{#snippet trigger()}
					<svg width="4" height="16" viewBox="0 0 4 16" fill="none" aria-hidden="true">
						<circle cx="2" cy="2" r="1.6" fill="currentColor" />
						<circle cx="2" cy="8" r="1.6" fill="currentColor" />
						<circle cx="2" cy="14" r="1.6" fill="currentColor" />
					</svg>
				{/snippet}
				<div class="py-1.5">
					{#each menuItems as item (item.label)}
						<DropdownMenu.Item
							class="{menuItem} {item.danger ? 'text-rose-600' : 'text-zinc-700'}"
							onSelect={item.onSelect}
						>
							{item.label}
						</DropdownMenu.Item>
					{/each}
				</div>
			</Menu>
		</div>
	{/if}
</div>
