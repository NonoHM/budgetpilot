<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import Icon from '../ui/Icon.svelte';

	/**
	 * One round button: it sends, and while an answer comes it stops it. 44 px to press, 36 drawn. With
	 * nothing to send it is `aria-disabled`: `disabled`, it would drop the focus as each answer ends.
	 */
	let { working, empty, onstop }: { working: boolean; empty: boolean; onstop: () => void } =
		$props();
</script>

<button
	type={working ? 'button' : 'submit'}
	aria-label={working ? m.assistant_stop() : m.assistant_send()}
	aria-disabled={!working && empty}
	onclick={(event) => {
		if (!working) return void (empty && event.preventDefault());
		// Stopped, the button sends again before this press is over: it would send what is in the field.
		event.preventDefault();
		onstop();
	}}
	class="ask -m-1 h-11 w-11 shrink-0 rounded-full p-1 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
	class:working
>
	<span class="disc grid h-9 w-9 place-items-center rounded-full">
		<span class="glyph arrow"><Icon name="arrow-up" class="h-5 w-5" /></span>
		<span class="glyph square"></span>
	</span>
</button>

<style>
	.disc {
		--ease: var(--ease-settle);
		background: var(--color-inverse);
		color: var(--color-on-inverse);
		transition:
			background-color 160ms var(--ease),
			color 160ms var(--ease),
			scale 120ms var(--ease);
	}
	.ask[aria-disabled='true'] .disc {
		background: var(--color-zinc-100);
		color: var(--color-muted);
	}
	.ask:active:not([aria-disabled='true']) .disc {
		scale: 0.92;
	}
	/* The arrow shrinks into the square that stops it, and back. */
	.glyph {
		grid-area: 1 / 1;
		transition:
			opacity 180ms var(--ease),
			scale 180ms var(--ease),
			filter 180ms var(--ease);
	}
	.square {
		width: 0.75rem;
		height: 0.75rem;
		border-radius: 3.5px;
		background: currentColor;
	}
	.ask:not(.working) .square,
	.working .arrow {
		opacity: 0;
		scale: 0.5;
		filter: blur(2px);
	}
	@media (prefers-reduced-motion: reduce) {
		.disc,
		.glyph {
			transition: none;
		}
	}
</style>
