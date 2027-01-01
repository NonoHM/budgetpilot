<script lang="ts">
	import { resolve } from '$app/paths';
	import BrandSymbol from './BrandSymbol.svelte';

	/**
	 * `symbol={false}`: the caller draws the symbol itself, at the lockup's own distance. `shrinks`:
	 * under 360 px the symbol stands alone, since the phone's header has no room for the name. Elsewhere
	 * it does so only when the browser's text is set so large that the name would leave its card.
	 */
	let { symbol = true, shrinks = false }: { symbol?: boolean; shrinks?: boolean } = $props();
</script>

<!--
	The horizontal lockup (static/brand/logo-light.svg) with live text: the symbol is 1.64 cap heights
	tall and sits 0.36 of its height from the name, as in the generated file. The image is decorative,
	the link's name is the text. Rules of use: DESIGN.md, « Brand ».
-->
<a
	class="inline-flex items-center gap-2.5 font-heading text-2xl font-bold text-zinc-950"
	href={resolve('/')}
>
	{#if symbol}<BrandSymbol />{/if}<span
		class={shrinks ? 'max-[22.4375rem]:sr-only' : 'max-[18rem]:sr-only'}
	>
		BudgetPilot
	</span>
</a>
