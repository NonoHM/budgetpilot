<script lang="ts">
	import type { Turn } from '$lib/assistant/conversation.svelte';
	import { failureOf } from '$lib/assistant/failure';
	import { nextQuestions } from '$lib/assistant/questions';
	import { turnVisual } from '$lib/assistant/visual';
	import * as m from '$lib/paraglide/messages';
	import Button from '../Button.svelte';
	import Icon from '../ui/Icon.svelte';
	import InfoTip from '../ui/InfoTip.svelte';
	import AssistantSentence from './AssistantSentence.svelte';
	import AssistantVisual from './AssistantVisual.svelte';

	/** A question, then what comes: the figures as soon as they are read, and the AI's sentence after. */
	let {
		turn,
		arrives,
		last,
		asked,
		onask,
		onretry
	}: {
		turn: Turn;
		/** It came while the window was open: what was already there does not move again. */
		arrives: boolean;
		last: boolean;
		/** Every question so far, which are not offered again. */
		asked: readonly string[];
		onask: (question: string) => void;
		onretry: () => void;
	} = $props();

	const card = $derived(turn.cards.at(-1));
	const visual = $derived(turnVisual(turn));
	const outcome = $derived(turn.outcome);
	const failure = $derived(outcome && failureOf(outcome));
	const answered = $derived(outcome?.kind === 'text' || outcome?.kind === 'withheld');
	const gap = $derived(visual ? 'mt-3' : 'mt-5');
</script>

{#snippet again()}
	<Button variant="secondary" size="field" class="mt-3" onclick={onretry}>
		{m.common_retry()}
	</Button>
{/snippet}

<article class:arrives data-assistant-turn>
	<h3
		class="question ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-zinc-100 px-4 py-2.5 text-sm font-normal wrap-anywhere text-ink"
	>
		{turn.question}
	</h3>
	{#if visual}
		<div class="mt-5">
			<!-- A second tool replaces the drawing of the first. -->
			{#key card}<AssistantVisual {visual} {arrives} />{/key}
		</div>
	{/if}

	{#if !outcome}
		<p class="{gap} w-fit text-sm" aria-hidden="true">
			<span class="waiting">{visual ? m.assistant_writing() : m.assistant_reading()}</span>
		</p>
	{:else if outcome.kind === 'text'}
		<div class={gap}><AssistantSentence segments={outcome.segments} {arrives} /></div>
	{:else if outcome.kind === 'withheld'}
		<div class="{gap} -mr-3 flex items-center text-sm text-muted [&_button]:-my-3.5">
			<p>{m.assistant_withheld()}</p>
			<InfoTip text={m.assistant_withheld_info()} />
		</div>
		{#if !visual && last}{@render again()}{/if}
	{:else if failure}
		<div class="{gap} flex gap-2 text-sm">
			<Icon name="warning-circle" class="h-5 w-5 shrink-0 text-rose-600" />
			<div class="min-w-0">
				<p class="text-ink">{failure.text}</p>
				{#if failure.again && last}{@render again()}{/if}
			</div>
		</div>
	{:else if outcome.kind === 'stopped'}
		<p class="{gap} text-sm text-muted">{m.assistant_stopped()}</p>
		{#if last}{@render again()}{/if}
	{/if}

	{#if last && answered}
		<div class="mt-4 flex flex-wrap gap-2">
			{#each nextQuestions(visual?.kind, asked) as question, index (question)}
				<button
					type="button"
					onclick={() => onask(question)}
					style:--i={index}
					class="next min-h-11 rounded-3xl border border-zinc-200 px-3.5 py-2 text-left text-sm text-ink hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none active:scale-[0.97]"
				>
					{question}
				</button>
			{/each}
		</div>
	{/if}
</article>

<style>
	.waiting {
		color: var(--color-muted);
	}
	.next {
		transition:
			background-color 120ms,
			scale 120ms;
	}
	@media (prefers-reduced-motion: reduce) {
		.next {
			transition: none;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		/* The one loop of the app beside the spinner: a light crosses the words while they are true. */
		.waiting {
			color: transparent;
			background: linear-gradient(
					100deg,
					var(--color-muted) 40%,
					var(--color-zinc-950) 50%,
					var(--color-muted) 60%
				)
				100% 0 / 250% 100%;
			background-clip: text;
			animation: waiting 1.6s linear infinite;
		}
		.arrives {
			--ease: var(--ease-settle);
		}
		.arrives .question {
			transform-origin: 100% 100%;
			animation: sent 240ms var(--ease) backwards;
		}
		.arrives .next {
			animation: rises 240ms var(--ease) backwards;
			animation-delay: calc(420ms + var(--i) * 50ms);
		}
	}
	@media (forced-colors: active) {
		.waiting {
			color: CanvasText;
			background: none;
		}
	}
	@keyframes waiting {
		to {
			background-position: 0 0;
		}
	}
	@keyframes sent {
		from {
			opacity: 0;
			transform: translateY(16px) scale(0.96);
		}
	}
	@keyframes rises {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
</style>
