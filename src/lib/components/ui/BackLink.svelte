<script lang="ts">
	import { pressable } from '$lib/press';
	import { pressNeutral, pressTransition, transitionHover } from '$lib/styles';

	// The link from a sub-page to its parent, above the page's h1 (iOS's back button, Material's
	// navigation icon, GOV.UK's back link all lead the title). A drawn chevron, not a « ← »
	// glyph, so it sits on the text's centre in every font; the label is the PARENT's name, so the
	// member reads where it goes. -ml-2 pulls the chevron onto the h1's left edge while the 44 px
	// target keeps its padding. Hover and press are a surface: brick 4's underline-only affordance
	// is for links inside an interactive context, and this one stands alone at the top of a page.
	let { href, label }: { href: string; label: string } = $props();
</script>

<!-- `href` is a caller-resolved route -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<a
	use:pressable
	{href}
	class="-ml-2 inline-flex min-h-11 min-w-11 items-center gap-0.5 self-start rounded-lg pr-3 pl-1 text-sm font-medium text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none {transitionHover} {pressTransition} {pressNeutral}"
>
	<svg
		aria-hidden="true"
		class="size-5 shrink-0 rtl:-scale-x-100"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
	>
		<path d="m15 18-6-6 6-6" />
	</svg>{label}
</a>
<!-- eslint-enable svelte/no-navigation-without-resolve -->
