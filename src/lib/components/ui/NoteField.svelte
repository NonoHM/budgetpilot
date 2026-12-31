<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import { MAX_NOTE_LENGTH } from '$lib/domain/transactionNote';
	import { inputBase } from '$lib/styles';

	// A text of a few lines: it grows with what is typed, then scrolls. The room left is said only
	// near the end, as on the note of a split part.
	let {
		value = $bindable(''),
		name,
		label,
		describedby,
		class: extraClass = '',
		...rest
	}: {
		value?: string;
		name: string;
		/** Its name for a screen reader, where no visible label holds it. */
		label?: string;
		describedby?: string;
		class?: string;
		[key: string]: unknown;
	} = $props();

	const id = $props.id();
	const COUNT_FROM = 400;
	const counted = $derived(value.length >= COUNT_FROM);
</script>

<div class="grid gap-1">
	<textarea
		{name}
		bind:value
		rows="2"
		maxlength={MAX_NOTE_LENGTH}
		aria-label={label}
		aria-describedby={[describedby, counted && `${id}-left`].filter(Boolean).join(' ') || undefined}
		class="{inputBase} field-sizing-content !h-auto max-h-48 min-h-16 w-full resize-none py-2.5 wrap-anywhere {extraClass}"
		{...rest}></textarea>
	{#if counted}
		<p id="{id}-left" class="text-right text-xs text-zinc-500 tabular-nums">
			{m.transactions_note_remaining({ remaining: MAX_NOTE_LENGTH - value.length })}
		</p>
	{/if}
</div>
