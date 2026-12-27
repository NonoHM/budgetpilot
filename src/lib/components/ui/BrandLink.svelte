<script lang="ts">
	import { resolve } from '$app/paths';
	import BrandSymbol from './BrandSymbol.svelte';

	/** `symbol={false}`: the caller draws the symbol itself, at the lockup's own distance. */
	let { symbol = true }: { symbol?: boolean } = $props();
</script>

<!--
	The horizontal lockup (static/brand/logo-light.svg) with live text: the symbol is 1.5 cap heights
	tall and sits 0.36 of its height from the name, as in the generated file. The image is decorative,
	the link's name is the text. Rules of use: DESIGN.md, « Brand ».
-->
<a
	class="inline-flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-zinc-950"
	href={resolve('/')}
>
	{#if symbol}<BrandSymbol />{/if}BudgetPilot
</a>
