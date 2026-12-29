<script lang="ts">
	import {
		HEAD_HEIGHT,
		MOTIF_LEFT,
		PAGE_WIDTH,
		RELIEF,
		RELIEF_MARK,
		RIBBON,
		weave
	} from '$lib/pdf/motif';
	import { headColors, type PdfGround, type PdfMotif } from '$lib/pdf/style';

	/** The drawing of a PDF's head, small, as the picture of its choice. */
	let { motif, ground, accent }: { motif: PdfMotif; ground: PdfGround; accent: string } = $props();
	const head = $derived(headColors(ground, accent));
	const box = `${MOTIF_LEFT} 0 ${PAGE_WIDTH - MOTIF_LEFT} ${HEAD_HEIGHT - 20}`;
	// At this size the faint lines of the page would not be seen.
	const line = $derived(ground === 'paper' ? '#71717a' : head.muted);
</script>

<svg viewBox={box} class={['h-10 rounded', ground === 'paper' && 'ring-1 ring-zinc-300']}>
	<rect x={MOTIF_LEFT} width={PAGE_WIDTH} height={HEAD_HEIGHT} fill={head.ground} />
	{#if motif === 'weave'}
		<path
			d={weave(HEAD_HEIGHT)}
			fill="none"
			stroke={line}
			stroke-width="2.4"
			stroke-linecap="round"
		/>
	{:else if motif === 'relief'}
		<!-- One line in two. -->
		{#each RELIEF as d, index (index)}
			{#if index % 2 === RELIEF_MARK % 2}
				<path
					{d}
					fill="none"
					stroke={index === RELIEF_MARK ? head.mark : line}
					stroke-width={index === RELIEF_MARK ? 7 : 2.4}
				/>
			{/if}
		{/each}
	{:else if motif === 'ribbon'}
		{#each RIBBON as { d, side } (d)}<path {d} fill={head[side][0]} />{/each}
	{/if}
</svg>
