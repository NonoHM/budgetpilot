<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '$lib/forms/enhance';
	import { normalizeNote } from '$lib/domain/transactionNote';
	import * as m from '$lib/paraglide/messages';
	import AlertBanner from './AlertBanner.svelte';
	import Button from './Button.svelte';
	import NoteField from './ui/NoteField.svelte';

	/**
	 * The member's note on a transaction, in the detail panel and in the phone's sheet. Built like
	 * `TransactionTagsEditor` beside it: the page owns where it posts, what follows, and the guard
	 * that `dirty` feeds.
	 */
	let {
		transactionId,
		note,
		action,
		enhanceSubmit,
		saving = false,
		saved = false,
		error,
		dirty = $bindable()
	}: {
		transactionId: string;
		/** What the server holds. */
		note: string | null;
		action: string;
		enhanceSubmit: SubmitFunction;
		saving?: boolean;
		saved?: boolean;
		error?: string;
		dirty?: boolean;
	} = $props();

	const instanceId = $props.id();
	const hintId = `note-save-hint-${instanceId}`;
	const stored = $derived(normalizeNote(note));

	// svelte-ignore state_referenced_locally
	let value = $state(normalizeNote(note));
	const isDirty = $derived(normalizeNote(value) !== stored);

	// What this effect last acted on. Plain variables: its own writes must not run it again.
	// Starting from the props keeps what was typed before the page was ready.
	// svelte-ignore state_referenced_locally
	let lastRow = transactionId;
	// svelte-ignore state_referenced_locally
	let lastStored = normalizeNote(note);

	$effect(() => {
		const row = transactionId;
		const next = stored;
		if (row === lastRow && next === lastStored) return;
		// On the same row, words typed since the save left, or since another tab wrote, stay.
		if (row !== lastRow || normalizeNote(value) === lastStored) value = next;
		lastRow = row;
		lastStored = next;
	});

	$effect(() => {
		if (dirty !== isDirty) dirty = isDirty;
	});
</script>

<form method="POST" {action} use:enhance={enhanceSubmit}>
	<fieldset class="rounded-xl border border-zinc-200 p-3">
		<legend class="px-1 text-sm font-semibold">{m.transactions_notes_heading()}</legend>
		<input type="hidden" name="transactionId" value={transactionId} />
		<div class="mt-1 grid gap-2">
			<NoteField name="note" label={m.transactions_notes_heading()} bind:value />
			{#if error}
				<AlertBanner variant="error" size="sm">{error}</AlertBanner>
			{/if}
			<div>
				<Button
					type="submit"
					variant="secondary"
					size="sm"
					loading={saving}
					done={saved && !isDirty}
					doneLabel={m.common_saved()}
					softDisabled={!isDirty}
					aria-describedby={isDirty ? undefined : hintId}
				>
					{m.common_save()}
				</Button>
			</div>
			{#if !isDirty}
				<p id={hintId} class="sr-only">{m.transactions_note_save_hint()}</p>
			{/if}
		</div>
	</fieldset>
</form>
