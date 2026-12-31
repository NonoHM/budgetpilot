<script lang="ts">
	import type { Snippet } from 'svelte';
	import RowMenu, { type RowMenuItem } from '$lib/components/ui/RowMenu.svelte';
	import { pressable } from '$lib/press';
	import { heldRow } from '$lib/rowGestures';
	import { cardBase, pressSurface, pressTransition, transitionHover } from '$lib/styles';

	// Generic mobile replacement for a table row (< lg). Primary content is always visible (the
	// columns you'd scan in a table); the row's actions sit in one « ⋮ » menu at the top right
	// (#1295), and details are reached by navigating to `href`.
	let {
		active = false,
		href,
		linkId,
		onOpen,
		pick,
		pickId,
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
		/** Opens a dialog about the row, in place of `href`. The children are then phrasing content only. */
		onOpen?: () => void;
		/** The card is ticked rather than opened: the children draw the `CheckMark`. */
		pick?: { checked: boolean; label: string; onchange: (checked: boolean) => void };
		/** The row's id for `rowGestures`, on a list whose rows can be ticked. */
		pickId?: string;
		/** The menu button's accessible name, unique per row (« Actions for {name} »). */
		menuLabel?: string;
		menuItems?: RowMenuItem[];
		children: Snippet;
	} = $props();
</script>

<!-- Focus rings are inset: the overflow-hidden wrapper (needed so hover/press
     backgrounds respect the card radius) would clip a default outline or an
     offset ring drawn outside the focused element. -->
<div
	data-pick-row={pickId}
	class="relative overflow-hidden {pickId ? heldRow : ''} {cardBase} {active
		? 'bg-zinc-50 ring-1 ring-zinc-900/10 ring-inset'
		: ''} {pick?.checked ? 'border-zinc-500! bg-zinc-50' : ''}"
>
	{#if pick}
		<label
			use:pressable
			class="block cursor-pointer p-4 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-zinc-400 has-[input:focus-visible]:ring-inset {transitionHover} {pressTransition} {pressSurface}"
		>
			<input
				type="checkbox"
				checked={pick.checked}
				aria-label={pick.label}
				onchange={(event) => {
					pick.onchange(event.currentTarget.checked);
					// A tick refused leaves the native box checked on its own. The last one gone can end the mode.
					event.currentTarget.checked = pick?.checked ?? false;
				}}
				class="sr-only"
			/>
			{@render children()}
		</label>
	{:else if href}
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
	{:else if onOpen}
		<button
			use:pressable
			type="button"
			aria-haspopup="dialog"
			onclick={onOpen}
			class="block w-full p-4 text-left {menuItems.length
				? 'pr-12'
				: ''} hover:bg-zinc-50 active:bg-zinc-100 {transitionHover} {pressTransition} {pressSurface} focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset"
		>
			{@render children()}
		</button>
	{:else}
		<div class="p-4 {menuItems.length ? 'pr-12' : ''}">
			{@render children()}
		</div>
	{/if}

	<!-- A sibling of the link, never inside it: a button in an <a> is nested-interactive. -->
	{#if menuItems.length && menuLabel}
		<div class="absolute top-1 right-1">
			<RowMenu label={menuLabel} items={menuItems} />
		</div>
	{/if}
</div>
