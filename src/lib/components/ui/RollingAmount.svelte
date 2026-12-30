<script lang="ts">
	import { MOTION, prefersReducedMotion } from '$lib/motion';

	/**
	 * An amount whose changed digits slide in when its value changes: up for a rise, down for a fall.
	 * The new amount is in the page at once. It never counts through values in between, which would
	 * show sums that are false. The same amount hidden or shown again (#1826) just changes. At rest it is one plain text node, so it reads and copies as text.
	 */
	let { cents, text }: { cents: number; text: string } = $props();

	let shown: { cents: number; text: string } | undefined;
	let rolling = $state.raw<{ char: string; order: number }[] | null>(null);
	let rises = $state(true);

	$effect.pre(() => {
		const before = shown;
		shown = { cents, text };
		if (!before || before.cents === cents || prefersReducedMotion()) {
			rolling = null;
			return;
		}
		rises = cents >= before.cents;
		// Lined up from the right, so « 950 » becoming « 1 950 » moves one digit and not four.
		const offset = before.text.length - text.length;
		let order = 0;
		rolling = [...text].map((char, i) => ({
			char,
			order: /\d/.test(char) && before.text[i + offset] !== char ? order++ : -1
		}));
		const timer = setTimeout(
			() => (rolling = null),
			MOTION.digitMs + order * MOTION.digitStaggerMs
		);
		return () => clearTimeout(timer);
	});
</script>

<span class="whitespace-nowrap">
	{#if rolling}{#each rolling as { char, order }, i (i)}{#if order < 0}{char}{:else}<span
					data-rolling
					class="roll"
					class:falls={!rises}
					style:animation-duration="{MOTION.digitMs}ms"
					style:animation-delay="{order * MOTION.digitStaggerMs}ms"
				>
					{char}
				</span>{/if}{/each}{:else}{text}{/if}
</span>

<style>
	.roll {
		--from: 30%;
		display: inline-block;
		animation: roll cubic-bezier(0.23, 1, 0.32, 1) backwards;
	}
	.falls {
		--from: -30%;
	}
	@keyframes roll {
		from {
			/* Never fully hidden: « 12 950 » without its first digits would read « 950 ». */
			opacity: 0.35;
			transform: translateY(var(--from));
		}
	}
</style>
