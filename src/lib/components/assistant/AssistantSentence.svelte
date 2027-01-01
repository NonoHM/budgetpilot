<script lang="ts">
	import type { Segment } from '$lib/server/assistant/sentence';
	import { segmentText } from './sentenceText';

	/**
	 * The AI's sentence, checked by the server and drawn part by part: an amount is the app's own, and
	 * what a bank or a shop wrote is quoted. All of it is text, whatever it holds.
	 */
	let { segments, arrives }: { segments: readonly Segment[]; arrives: boolean } = $props();

	const words = $derived(
		segments.flatMap((segment) => {
			const text = segmentText(segment);
			return segment.kind === 'text'
				? text.split(/(?<=\s)/).map((word) => ({ word, tag: 'span' }))
				: [{ word: text, tag: segment.kind === 'label' ? 'bdi' : 'span' }];
		})
	);
</script>

<!-- No space between the words but their own. The mark says to a program what the window's title says to
     a reader: an AI wrote this (EU AI Act, article 50(2); docs/reference/aisvs-map.md). -->
<p
	class="text-sm leading-relaxed wrap-anywhere text-ink"
	class:arrives
	data-assistant-sentence
	data-ai-generated="true"
>
	{#each words as { word, tag }, index (index)}<svelte:element
			this={tag}
			class="word"
			style:--i={Math.min(index, 24)}
		>
			{word}
		</svelte:element>{/each}
</p>

<style>
	@media (prefers-reduced-motion: no-preference) {
		.arrives .word {
			animation: word 260ms var(--ease-settle) backwards;
			animation-delay: calc(var(--i) * 18ms);
		}
	}
	@keyframes word {
		from {
			opacity: 0;
			filter: blur(3px);
		}
	}
</style>
