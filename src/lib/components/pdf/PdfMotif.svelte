<script lang="ts">
	import { HEAD_HEIGHT, MOTIF_LEFT, PAGE_WIDTH, RIBBON, weave } from '$lib/pdf/motif';
	import { HEAD_COLORS, type PdfGround, type PdfMotif } from '$lib/pdf/style';

	/** The drawing of a PDF's head, small, as the picture of its choice. */
	let { motif, ground, accent }: { motif: PdfMotif; ground: PdfGround; accent: string } = $props();
	const head = $derived(HEAD_COLORS[ground]);
	const box = `${MOTIF_LEFT} 0 ${PAGE_WIDTH - MOTIF_LEFT} ${HEAD_HEIGHT - 20}`;
</script>

<svg viewBox={box} class={['h-10 rounded', ground === 'paper' && 'ring-1 ring-zinc-300']}>
	<rect x={MOTIF_LEFT} width={PAGE_WIDTH} height={HEAD_HEIGHT} fill={head.ground} />
	{#if motif === 'weave'}
		<path
			d={weave(HEAD_HEIGHT)}
			fill="none"
			stroke={ground === 'ink' ? '#a1a1aa' : '#71717a'}
			stroke-width="2.4"
			stroke-linecap="round"
		/>
	{:else if motif === 'ribbon'}
		{#each RIBBON as { d, side } (d)}<path {d} fill={side === 'back' ? accent : head.ink} />{/each}
	{/if}
</svg>
