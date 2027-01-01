<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { TransitionConfig } from 'svelte/transition';
	import { MediaQuery } from 'svelte/reactivity';
	import { keepChoice } from '$lib/assistant/access';
	import type { Conversation } from '$lib/assistant/conversation.svelte';
	import { turnVisual, visualText } from '$lib/assistant/visual';
	import { failureOf } from '$lib/assistant/failure';
	import { QUESTION_MAX_CHARS } from '$lib/assistant/limits';
	import { starters } from '$lib/assistant/questions';
	import { trapTabKey } from '$lib/focus';
	import { easeOut, MOTION, motionDuration, prefersReducedMotion } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import type { AssistantAccess } from '$lib/server/assistant/access';
	import { sectionTitle } from '$lib/styles';
	import { visibleBox } from '$lib/visibleBox.svelte';
	import Icon from '../ui/Icon.svelte';
	import IconButton from '../ui/IconButton.svelte';
	import InfoTip from '../ui/InfoTip.svelte';
	import AskButton from './AskButton.svelte';
	import AssistantConsent from './AssistantConsent.svelte';
	import { sentenceText } from './sentenceText';
	import AssistantTurn from './AssistantTurn.svelte';

	/**
	 * The assistant, open: a column beside the page on a computer, which stays usable, and a screen of
	 * its own on a phone.
	 */
	let {
		access,
		conversation,
		origin,
		onclose
	}: {
		access: AssistantAccess;
		conversation: Conversation;
		/** Where the bubble was pressed: on a phone the screen grows from it. Null from the search. */
		origin: { x: number; y: number } | null;
		onclose: () => void;
	} = $props();

	const BUBBLE_RADIUS = 24;
	const wide = new MediaQuery('(min-width: 1024px)', true);
	const box = visibleBox(() => !wide.current);

	let column = $state<HTMLElement>();
	let field = $state<HTMLInputElement>();
	let log = $state<HTMLElement>();
	let saving = $state<'on' | 'off' | null>(null);
	let unsaved = $state(false);

	const { turns, working } = $derived(conversation);
	const last = $derived(turns.at(-1));
	/** What was answered before the window opened: neither moved nor said again. */
	let seen = $state(untrack(answeredSoFar));
	function answeredSoFar(): number {
		return conversation.turns.findLast(({ outcome }) => outcome)?.id ?? -1;
	}
	const asked = $derived(turns.map(({ question }) => question));
	/** The AI runs elsewhere, and the member has not agreed to it. */
	const consent = $derived(access.state !== 'on' && access.host !== null ? access.host : null);

	/** What a screen reader hears: each step once, then the figure and the sentence whole. */
	const said = $derived.by(() => {
		if (!last || last.id <= seen) return '';
		const { outcome, cards } = last;
		if (!outcome) return cards.length > 0 ? m.assistant_writing() : m.assistant_reading();
		const answered =
			outcome.kind === 'text'
				? sentenceText(outcome.segments)
				: outcome.kind === 'withheld' && m.assistant_withheld();
		const visual = turnVisual(last);
		if (answered) return [...(visual ? [visualText(visual)] : []), answered].join('. ');
		return failureOf(outcome)?.text ?? m.assistant_stopped();
	});

	export async function ask(question: string): Promise<void> {
		// Kept in the field until the member agrees, or until the answer before it is there.
		if (consent !== null || working) {
			conversation.draft = question;
			return;
		}
		// A question picked from the list leaves what is being written.
		if (conversation.draft.trim() === question.trim()) conversation.draft = '';
		await follow(conversation.ask(question));
	}

	async function follow(answered: Promise<void>): Promise<void> {
		await tick();
		keepFocus();
		log?.lastElementChild?.scrollIntoView({
			block: 'start',
			behavior: prefersReducedMotion() ? 'auto' : 'smooth'
		});
		await answered;
	}

	async function choose(use: 'on' | 'off'): Promise<void> {
		saving = use;
		unsaved = !(await keepChoice(use, access.host));
		saving = null;
		if (use === 'off' && !unsaved) return onclose();
		await tick();
		if (!unsaved && conversation.draft.trim() !== '') void ask(conversation.draft);
		else keepFocus();
	}

	async function clear(): Promise<void> {
		conversation.clear();
		await tick();
		focus();
	}

	export function focus(): void {
		// On a phone the keyboard would hide half of what the screen offers.
		if (wide.current && field) field.focus();
		else column?.focus();
	}
	// Again when the window goes from a phone's width to a computer's: another element takes over.
	$effect(() => {
		void wide.current;
		untrack(() => {
			seen = answeredSoFar();
			focus();
		});
	});
	/** The button just pressed may leave with what it stood in, and the focus with it. */
	function keepFocus(): void {
		if (!column?.contains(document.activeElement)) focus();
	}
	// The field leaves when the member has to agree first, and comes back after it. Elsewhere on the
	// page, the focus stays where it is.
	$effect(() => {
		void consent;
		void access.state;
		if (document.activeElement === document.body) untrack(focus);
	});

	function handleKeydown(event: KeyboardEvent): void {
		if (!wide.current) trapTabKey(event, column ?? null);
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		event.preventDefault();
		// Not for the page beside it too.
		event.stopPropagation();
		onclose();
	}

	/** From the bubble it becomes, on a phone; from the edge, on a computer; from the search, a fade. */
	function unfold(node: HTMLElement, { out = false }: { out?: boolean } = {}): TransitionConfig {
		const grows = !wide.current && origin !== null;
		const duration = motionDuration(out ? MOTION.overlayOutMs : grows ? 340 : MOTION.overlayInMs);
		const reach = Math.hypot(node.clientWidth, node.clientHeight);
		return {
			duration,
			easing: easeOut,
			css: (t, u) =>
				grows
					? `clip-path: circle(${BUBBLE_RADIUS + (reach - BUBBLE_RADIUS) * t}px at ${origin.x}px ${origin.y}px); opacity: ${Math.min(1, t * 6)}`
					: wide.current
						? `transform: translateX(${u * 100}%)`
						: `opacity: ${t}`
		};
	}
</script>

<svelte:element
	this={wide.current ? 'aside' : 'div'}
	bind:this={column}
	role={wide.current ? undefined : 'dialog'}
	aria-modal={wide.current ? undefined : 'true'}
	aria-label={m.assistant_title()}
	tabindex="-1"
	onkeydown={handleKeydown}
	data-assistant
	style:top={box.current ? `${box.current.top}px` : undefined}
	style:height={box.current ? `${box.current.height}px` : undefined}
	class="fixed inset-x-0 top-0 z-50 flex h-dvh flex-col bg-surface text-ink outline-none lg:left-auto lg:z-30 lg:w-[22.5rem] lg:border-l lg:border-border"
	in:unfold
	out:unfold={{ out: true }}
>
	<!-- On two lines where the text is drawn larger, rather than a close button out of the screen. -->
	<header class="flex min-h-16 shrink-0 flex-wrap items-center pr-2 pl-5 lg:min-h-20">
		<div class="flex items-center gap-1">
			<h2 class={sectionTitle}>{m.assistant_title()}</h2>
			<InfoTip text={m.assistant_info()} />
		</div>
		<div class="ml-auto flex gap-1">
			{#if turns.length > 0}
				<IconButton label={m.assistant_new()} onclick={clear}>
					<Icon name="new-conversation" class="h-5 w-5" />
				</IconButton>
			{/if}
			<IconButton label={m.common_close()} onclick={onclose}>
				<Icon name="close" class="h-5 w-5" />
			</IconButton>
		</div>
	</header>

	<div class="log flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pt-2 pb-5">
		{#if consent !== null}
			<div class="mt-auto lg:mt-0">
				<AssistantConsent host={consent} {saving} failed={unsaved} onchoose={choose} />
			</div>
		{:else if access.state !== 'on' && turns.length === 0}
			<p class="text-sm text-muted">{m.assistant_error_off()}</p>
		{:else if turns.length === 0}
			<div class="mt-auto lg:mt-0">
				<p class="font-heading text-2xl font-bold text-balance">{m.assistant_start()}</p>
				<ul class="mt-6 divide-y divide-zinc-100 border-y border-zinc-100">
					{#each starters() as question (question)}
						<li>
							<button
								type="button"
								onclick={() => ask(question)}
								class="flex min-h-12 w-full items-center gap-3 py-2 text-left text-sm font-medium text-ink hover:text-zinc-600 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none active:bg-zinc-100"
							>
								<span class="flex-1">{question}</span>
								<Icon name="chevron-right" class="h-4 w-4 shrink-0 text-muted" />
							</button>
						</li>
					{/each}
				</ul>
			</div>
		{:else}
			<div bind:this={log} class="space-y-8">
				{#each turns as turn, index (turn.id)}
					{@const arrives = turn.id > seen}
					<!-- The question just sent goes to the top, and its answer has the whole height. -->
					<div class={arrives && index > 0 && turn === last ? 'room' : ''}>
						<AssistantTurn
							{turn}
							{arrives}
							last={turn === last}
							{asked}
							onask={ask}
							onretry={() => void follow(conversation.retry())}
						/>
					</div>
				{/each}
			</div>
		{/if}
	</div>

	<p class="sr-only" role="status" data-ai-generated={last?.outcome?.kind === 'text' || undefined}>
		{said}
	</p>

	{#if consent === null && access.state === 'on'}
		<form
			onsubmit={(event) => {
				event.preventDefault();
				void ask(conversation.draft);
			}}
			class="shrink-0 border-t border-border px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]"
		>
			<div
				class="flex items-center gap-2 rounded-full border border-zinc-200 pr-1.5 pl-5 transition-[border-color,box-shadow] duration-150 focus-within:border-zinc-500 focus-within:ring-2 focus-within:ring-zinc-400/25 motion-reduce:transition-none"
			>
				<input
					bind:this={field}
					bind:value={conversation.draft}
					aria-label={m.assistant_field()}
					placeholder={turns.length > 0
						? m.assistant_placeholder_next()
						: m.assistant_placeholder()}
					maxlength={QUESTION_MAX_CHARS}
					autocomplete="off"
					enterkeyhint="send"
					class="h-12 min-w-0 flex-1 border-0 bg-transparent p-0 text-base placeholder:text-muted focus:ring-0 focus:outline-none lg:text-sm"
				/>
				<AskButton {working} empty={conversation.draft.trim() === ''} onstop={conversation.stop} />
			</div>
		</form>
	{/if}
</svelte:element>

<style>
	.log {
		container-type: size;
	}
	.room {
		min-height: 100cqh;
	}
</style>
