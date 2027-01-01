<script lang="ts">
	import { tick } from 'svelte';
	import { scale } from 'svelte/transition';
	import { afterNavigate } from '$app/navigation';
	import type { Conversation } from '$lib/assistant/conversation.svelte';
	import { easeOut, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import type { AssistantAccess } from '$lib/server/assistant/access';
	import Icon from '../ui/Icon.svelte';
	import AssistantColumn from './AssistantColumn.svelte';

	/** The bubble at the corner of every page, and what it opens. Switched off, neither is there. */
	let {
		access,
		conversation,
		open = $bindable(false)
	}: { access: AssistantAccess; conversation: Conversation; open?: boolean } = $props();

	let bubble = $state<HTMLElement>();
	let column = $state<AssistantColumn>();
	let origin = $state.raw<{ x: number; y: number } | null>(null);
	let opener: Element | null = null;

	/** From the search or from Settings, with the question typed there if there is one. */
	export async function openWith(question?: string): Promise<void> {
		if (!open) {
			origin = null;
			opener = document.activeElement;
			open = true;
			await tick();
		} else {
			column?.focus();
		}
		if (question) void column?.ask(question);
	}

	function openFromBubble(): void {
		const { left, top, width, height } = bubble!.getBoundingClientRect();
		origin = { x: left + width / 2, y: top + height / 2 };
		opener = null;
		open = true;
	}

	async function close(): Promise<void> {
		open = false;
		await tick();
		const back = opener instanceof HTMLElement && opener.isConnected ? opener : bubble;
		(back ?? document.getElementById('main-content'))?.focus({ preventScroll: true });
	}

	// A link of an answer leads to a page, which a phone has to show. And the details of a transaction
	// stand where the column does on a window without room for both (`xl` in layout.css).
	afterNavigate(({ from, to }) => {
		if (!open || !from) return;
		const phone = !matchMedia('(min-width: 64rem)').matches;
		const oneOfTwo = matchMedia('(min-width: 80rem) and (max-width: 102.49rem)').matches;
		if (phone || (oneOfTwo && to?.url.searchParams.has('selected'))) open = false;
	});
</script>

{#if open}
	<AssistantColumn bind:this={column} {access} {conversation} {origin} onclose={close} />
{:else if access.state !== 'off'}
	<button
		bind:this={bubble}
		type="button"
		aria-label={m.assistant_title()}
		onclick={openFromBubble}
		data-assistant-bubble
		class="bubble fixed right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-inverse text-on-inverse shadow-lg transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.94] motion-reduce:transition-none lg:z-20"
		in:scale={{ start: 0.8, duration: motionDuration(200), easing: easeOut }}
		out:scale={{ start: 0.8, duration: motionDuration(120), easing: easeOut }}
	>
		<Icon name="assistant" class="h-6 w-6" />
	</button>
{/if}

<style>
	/* At the end of the tab bar, which leaves it the place (`AppNav`). */
	.bubble {
		bottom: calc(env(safe-area-inset-bottom) + 1.4rem);
	}
	/* No room left beside five tabs: above them. Text drawn larger counts as a narrower phone. */
	@media (width < 24.375rem) {
		.bubble {
			bottom: calc(env(safe-area-inset-bottom) + 6.5rem);
		}
	}
	@media (width >= 64rem) {
		.bubble {
			bottom: 1rem;
		}
	}
	/* A screen's own bar of actions takes the place of both. */
	:global(body:has([data-bottom-bar])) .bubble {
		display: none;
	}
</style>
