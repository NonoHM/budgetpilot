<script lang="ts">
	import { HEAD_HEIGHT, MOTIF_LEFT, PAGE_WIDTH, RIBBON, weave } from '$lib/pdf/motif';
	import type { PdfMotif } from '$lib/pdf/style';

	/** The drawing of a PDF's head, small, as the picture of its choice. */
	let { motif, accent }: { motif: PdfMotif; accent: string } = $props();
	const box = `${MOTIF_LEFT} 0 ${PAGE_WIDTH - MOTIF_LEFT} ${HEAD_HEIGHT - 20}`;
</script>

<svg viewBox={box} class="h-10 rounded">
	<rect x={MOTIF_LEFT} width={PAGE_WIDTH} height={HEAD_HEIGHT} fill="#09090b" />
	{#if motif === 'weave'}
		<path
			d={weave(HEAD_HEIGHT)}
			fill="none"
			stroke="#a1a1aa"
			stroke-width="2.4"
			stroke-linecap="round"
		/>
	{:else if motif === 'ribbon'}
		{#each RIBBON as { d, side } (d)}<path {d} fill={side === 'back' ? accent : '#fafafa'} />{/each}
	{/if}
</svg>
