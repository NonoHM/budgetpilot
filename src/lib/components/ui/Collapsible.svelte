<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		pressSurface,
		pressTransition,
		reveal,
		sectionTitle,
		transitionHover
	} from '$lib/styles';
	import Icon from './Icon.svelte';
	import InfoTip from './InfoTip.svelte';

	// A heading that folds what it names. The caller owns the state, so it can be remembered. The
	// chevron turns, the content does not slide: it is pressed often and must answer at once.
	let {
		label,
		open,
		ontoggle,
		children,
		folded,
		value,
		info,
		badge,
		section = false,
		phoneOnly = false,
		class: extraClass = ''
	}: {
		label: string;
		open: boolean;
		ontoggle: () => void;
		children: Snippet;
		/** What stays when closed, such as the current choice. Nothing by default. */
		folded?: Snippet;
		/**
		 * Makes it a row of a form: the label on the left, what is chosen inside on the right. Several
		 * lines go under the label instead, while it is closed.
		 */
		value?: string | readonly string[];
		/** Behind the « i » beside the label. Only with a `value`. */
		info?: string;
		/** Beside the label, open or closed, such as a count. Only without a `value`. */
		badge?: Snippet;
		/** Makes it a section's own `h2`, in the section title's type. Only without a `value`. */
		section?: boolean;
		/**
		 * Folds below `lg` only: from there the content always shows, with no heading. The content stays
		 * mounted, and is no group of its own: from `lg` nothing would name it. With an empty label nothing is there to unfold, and the heading goes.
		 */
		phoneOnly?: boolean;
		class?: string;
	} = $props();

	const id = $props.id();
</script>

{#snippet chevron()}
	<Icon
		name="chevron-right"
		class="h-4 w-4 shrink-0 transition-[rotate] duration-150 motion-reduce:transition-none {open
			? 'rotate-90'
			: ''}"
	/>
{/snippet}

{#snippet foldButton()}
	<button
		id="{id}-heading"
		type="button"
		aria-expanded={open}
		aria-controls="{id}-content"
		class="flex min-h-10 w-full items-center gap-2 text-left hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none {section
			? `${sectionTitle} text-zinc-900 focus-visible:ring-inset`
			: 'rounded-lg px-2.5 text-xs font-medium text-muted hover:bg-zinc-50'} {transitionHover} {extraClass}"
		onclick={ontoggle}
	>
		<span class="truncate">{label}</span>
		{@render badge?.()}
		<span class="ml-auto flex">{@render chevron()}</span>
	</button>
{/snippet}

{#if phoneOnly}
	{#if label}
		<button
			id="{id}-heading"
			type="button"
			aria-expanded={open}
			aria-controls="{id}-content"
			class="flex min-h-12 w-full items-center gap-2 text-left text-sm font-semibold text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none lg:hidden {transitionHover} {pressTransition} {pressSurface} {extraClass}"
			onclick={ontoggle}
		>
			<span class="min-w-0">{label}</span>
			<span class="ml-auto flex text-zinc-500">{@render chevron()}</span>
		</button>
	{/if}
{:else if value === undefined}
	{#if section}<h2>{@render foldButton()}</h2>{:else}{@render foldButton()}{/if}
{:else if typeof value !== 'string'}
	<button
		type="button"
		aria-expanded={open}
		aria-controls="{id}-content"
		class="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none {transitionHover} {extraClass}"
		onclick={ontoggle}
	>
		<span class="min-w-0 flex-1">
			<span id="{id}-heading" class="block text-sm font-medium text-zinc-900">{label}</span>
			{#if !open}
				{#each value as line (line)}
					<span class="mt-0.5 block text-xs text-zinc-500">{line}</span>
				{/each}
			{/if}
		</span>
		<span class="flex text-zinc-500">{@render chevron()}</span>
	</button>
{:else}
	<!-- A button cannot hold the « i », so the button is laid over the whole row, under it. -->
	<div class="relative flex min-h-12 items-center gap-1 rounded-xl px-3 {extraClass}">
		<span id="{id}-heading" class="shrink-0 text-sm font-medium text-zinc-900">{label}</span>
		{#if info}<span class="relative z-10 -mx-1.5 flex"><InfoTip text={info} /></span>{/if}
		<button
			type="button"
			aria-expanded={open}
			aria-controls="{id}-content"
			aria-labelledby="{id}-heading {id}-value"
			class="flex min-w-0 flex-1 items-center justify-end gap-2 text-sm text-zinc-500 after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-zinc-900"
			onclick={ontoggle}
		>
			<span id="{id}-value" class="truncate">{value}</span>
			{@render chevron()}
		</button>
	</div>
{/if}
<div
	id="{id}-content"
	role={phoneOnly ? undefined : 'group'}
	aria-labelledby={phoneOnly ? undefined : `${id}-heading`}
	class={phoneOnly ? (open ? reveal : 'max-lg:hidden') : ''}
>
	{#if open || phoneOnly}
		{@render children()}
	{:else}
		{@render folded?.()}
	{/if}
</div>
