<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { enhance } from '$lib/forms/enhance';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { flowDirectionOptions } from '$lib/i18n/flowDirectionOptions';
	import * as m from '$lib/paraglide/messages';
	import { inputBase } from '$lib/styles';
	import AlertBanner from './AlertBanner.svelte';
	import Button from './Button.svelte';
	import FormKey from './FormKey.svelte';
	import Modal from './Modal.svelte';
	import Combobox from './ui/Combobox.svelte';
	import Icon from './ui/Icon.svelte';
	import MoneyInput from './ui/MoneyInput.svelte';
	import NoteField from './ui/NoteField.svelte';
	import Select from './ui/Select.svelte';
	import TapLink from './ui/TapLink.svelte';

	/** A transaction typed by hand. Its page has the `createTransaction` action (`manualEntry.ts`). */
	let {
		open = $bindable(false),
		categories,
		currency,
		result
	}: {
		open?: boolean;
		categories: string[];
		/** That of the account manual entries go to. */
		currency: string;
		/** The page's `form`. */
		result: { createTransactionSuccess?: boolean; createTransactionError?: string } | null;
	} = $props();

	let category = $state('');
	let direction = $state('expense');
	let note = $state('');
	let noteOpen = $state(false);
	let submitting = $state(false);
	let unconfirmed = $state(false);
	// The page may lack what a lost answer stored. Refreshed once the form is closed: a refresh that
	// fails replaces the whole page, and what is typed with it.
	let behind = false;
	/** The refusal on show when the entry was given up: the next one starts without it. */
	let givenUp = $state.raw<typeof result>(null);

	function close() {
		givenUp = result;
		open = false;
	}

	$effect(() => {
		if (result?.createTransactionSuccess) open = false;
	});
	$effect(() => {
		if (open) return;
		category = '';
		direction = 'expense';
		note = '';
		noteOpen = false;
		unconfirmed = false;
		if (behind) void invalidateAll();
		behind = false;
	});
</script>

<Modal
	{open}
	title={m.dashboard_manual_modal_title()}
	variant="compact"
	busy={submitting}
	onClose={close}
>
	<!-- Visible mobile title: Modal's default header goes sr-only below lg
	     (see variant="compact"). Marked aria-hidden to avoid double-announcing
	     alongside that sr-only header, which already carries the dialog's accessible name. -->
	<p class="mb-4 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
		{m.dashboard_manual_modal_title()}
	</p>
	<form
		class="grid gap-3"
		method="POST"
		action="?/createTransaction"
		use:enhance={() => {
			submitting = true;
			return async ({ result: answer, update }) => {
				unconfirmed = answer.type === 'error';
				// The form stays open as typed, with its key.
				if (unconfirmed) behind = true;
				else await update();
				submitting = false;
			};
		}}
	>
		<FormKey />
		<label class="grid gap-1 text-sm font-medium">
			{m.dashboard_field_date()}
			<input
				class="{inputBase} !bg-zinc-50 lg:!bg-white"
				name="date"
				type="date"
				value={new Date().toISOString().slice(0, 10)}
				required
			/>
		</label>
		<label class="grid gap-1 text-sm font-medium">
			{m.dashboard_field_label()}
			<input
				class="{inputBase} !bg-zinc-50 lg:!bg-white"
				name="label"
				type="text"
				maxlength="120"
				placeholder={m.dashboard_field_label_placeholder()}
				required
			/>
		</label>
		<div class="grid grid-cols-2 gap-3">
			<label class="grid gap-1 text-sm font-medium">
				{m.bills_schedule_type()}
				<Select
					name="direction"
					bind:value={direction}
					options={flowDirectionOptions()}
					ariaLabel={m.bills_schedule_type()}
					class="!bg-zinc-50 lg:!bg-white"
				/>
			</label>
			<MoneyInput
				name="amount"
				label={m.dashboard_field_amount()}
				placeholder={m.dashboard_field_amount_placeholder()}
				allowZero={false}
				labelClass="text-sm font-medium"
				wrapperClass="!gap-1"
				{currency}
				inputClass="!bg-zinc-50 lg:!bg-white"
			/>
		</div>
		<label class="grid gap-1 text-sm font-medium">
			{m.budgets_field_category()}
			<Combobox
				name="category"
				value={category}
				options={categories.map((c) => ({ value: c, label: categoryDisplayName(c) }))}
				placeholder={m.dashboard_category_placeholder()}
				ariaLabel={m.budgets_field_category()}
				triggerClass="!bg-zinc-50 lg:!bg-white"
				onValueChange={(v) => (category = v)}
				required
			/>
		</label>
		<!-- Behind a button: the form stays as short as what a transaction needs. -->
		{#if noteOpen}
			<label class="grid gap-1 text-sm font-medium">
				{m.transactions_notes_heading()}
				<NoteField
					name="note"
					bind:value={note}
					class="!bg-zinc-50 font-normal lg:!bg-white"
					{@attach (node: HTMLElement) => node.focus()}
				/>
			</label>
		{:else}
			<TapLink class="gap-1.5 justify-self-start" onclick={() => (noteOpen = true)}>
				<Icon name="add" class="h-4 w-4" />
				{m.transactions_note_add()}
			</TapLink>
		{/if}
		{#if unconfirmed || (result?.createTransactionError && result !== givenUp)}
			<!-- `AlertBanner variant="error"` rather than a red paragraph, because a refused save that
			     only changes colour is not perceivable to a screen-reader user: the banner carries
			     `aria-live="assertive"`, a hand-rolled `<p>` carries nothing. This is the surface the
			     category field's refusal now arrives on — see `Combobox.svelte`'s `required`. -->
			<AlertBanner variant="error">
				{unconfirmed ? m.form_error_unconfirmed() : result?.createTransactionError}
			</AlertBanner>
		{/if}
		<div class="flex gap-2 border-t border-zinc-100 pt-3 lg:justify-end">
			<TapLink class="flex-1 justify-center lg:flex-none" onclick={close} disabled={submitting}>
				{m.common_cancel()}
			</TapLink>
			<Button type="submit" class="flex-1 lg:flex-none" size="sm" loading={submitting}>
				{m.dashboard_submit_add()}
			</Button>
		</div>
	</form>
</Modal>
