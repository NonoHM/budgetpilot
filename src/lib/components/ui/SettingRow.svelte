<script lang="ts">
	import type { Snippet } from 'svelte';
	import InfoTip from './InfoTip.svelte';

	// One setting on a line: its name, what it does behind the « i » when the name cannot say it, and
	// its control at the end. `below` holds what the choice opens or what went wrong with it.
	let {
		id,
		label,
		info,
		control,
		below
	}: {
		/** The control's, when it is one a `<label>` can press. */
		id?: string;
		label: string;
		info?: string;
		control: Snippet;
		below?: Snippet;
	} = $props();

	// The « i » holds on to the last word, so a name on two lines never leaves it alone at the end.
	const cut = $derived(label.lastIndexOf(' ') + 1);
</script>

<div>
	<!-- A name takes several lines beside its control; only a word too long for that sends the control
	     to the next line. -->
	<div class="flex min-h-14 flex-wrap items-center justify-end gap-x-3 py-1.5">
		<div class="min-w-0 flex-[1_1_min-content] text-sm font-medium text-zinc-900">
			{@render word(label.slice(0, cut))}<span class="whitespace-nowrap">
				{@render word(label.slice(cut))}{#if info}<span
						class="-my-3 -ml-1 inline-flex align-middle"
					>
						<InfoTip text={info} />
					</span>{/if}
			</span>
		</div>
		{@render control()}
	</div>
	{@render below?.()}
</div>

{#snippet word(text: string)}
	<!-- The padding makes the words as tall to press as the row, and moves no line. -->
	{#if id}<label for={id} class="py-3">{text}</label>{:else}{text}{/if}
{/snippet}
