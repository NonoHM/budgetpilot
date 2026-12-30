<script lang="ts">
	import { pressable } from '$lib/press';
	import { trailLink } from '$lib/styles';
	import Icon from './Icon.svelte';

	// The control from a screen to its parent, above the screen's heading (iOS's back button,
	// Material's navigation icon, GOV.UK's back link all lead the title). A drawn chevron, not a
	// « ← » or « ‹ » glyph, so it sits on the text's centre in every font; the label is the PARENT's
	// name, never « Back to », so the member reads where it goes. -ml-2 pulls the chevron onto the
	// heading's left edge while the 44 px target keeps its padding. Hover and press are a surface:
	// brick 4's underline-only affordance is for links inside an interactive context, and this one
	// stands alone at the top of a screen.
	//
	// `href` when the parent is a page; `onclick` when it is an earlier step of the same page (an
	// import step, a sheet reached from another sheet), rendered as a button. A link takes `onclick`
	// too, to go back in the history instead of following `href`.
	let {
		href,
		onclick,
		label
	}:
		| { href: string; onclick?: (event: MouseEvent) => void; label: string }
		| { href?: never; onclick: () => void; label: string } = $props();

	const classes = `-ml-2 gap-0.5 self-start pr-3 pl-1 ${trailLink}`;
</script>

{#snippet chevron()}
	<Icon name="chevron-left" class="size-5 shrink-0 rtl:-scale-x-100" />
{/snippet}

{#if href !== undefined}
	<!-- `href` is a caller-resolved route -->
	<!-- eslint-disable svelte/no-navigation-without-resolve -->
	<a use:pressable {href} class={classes} {onclick}>{@render chevron()}{label}</a>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
{:else}
	<button use:pressable type="button" class={classes} {onclick}>{@render chevron()}{label}</button>
{/if}
