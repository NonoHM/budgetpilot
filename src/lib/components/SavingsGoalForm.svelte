<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { enhance } from '$lib/forms/enhance';
	import { onMount, untrack } from 'svelte';
	import Combobox from './ui/Combobox.svelte';
	import Button from './Button.svelte';
	import AlertBanner from './AlertBanner.svelte';
	import FormKey from './FormKey.svelte';
	import MoneyInput from './ui/MoneyInput.svelte';
	import TapLink from './ui/TapLink.svelte';
	import { inputBase } from '$lib/styles';
	import * as m from '$lib/paraglide/messages';

	export interface SavingsGoalFormValues {
		id?: string;
		name: string;
		targetAmountEuros: string;
		trackingMode: 'manual' | 'linked';
		netWorthAccountId: string;
		currentAmountEuros: string;
		targetDate: string;
		/** The goal's currency (#1451): the amount fields read in it. */
		currency: string;
	}

	let {
		action,
		values: given,
		linkableAccounts,
		error,
		submitting = $bindable(false),
		onCancel,
		onSuccess
	}: {
		action: string;
		values: SavingsGoalFormValues;
		linkableAccounts: Array<{ id: string; name: string }>;
		error?: string;
		/** An answer is awaited: closing now would lose what it says. */
		submitting?: boolean;
		onCancel: () => void;
		onSuccess: () => void;
	} = $props();

	// Only the values it OPENS with: the parent remounts this component for each create/edit, and
	// builds them again each time the page is refreshed, which would empty the fields being typed in.
	const values = untrack(() => given);
	let trackingMode = $state(values.trackingMode);
	let netWorthAccountId = $state(values.netWorthAccountId);
	// Additive disclosure: the deadline field starts hidden unless the goal already has one
	// (editing an existing deadline must not hide it behind an extra click).
	let showDeadline = $state(values.targetDate !== '');
	let unconfirmed = $state(false);
	// The page keeps the error of the form opened before this one.
	let answered = $state(false);
	// The page behind may lack what a lost answer stored. Refreshed once the form is closed: a refresh
	// that fails replaces the whole page, and what is typed with it.
	let behind = false;
	onMount(() => () => {
		if (behind) void invalidateAll();
	});

	const accountOptions = $derived(
		linkableAccounts.map((account) => ({ value: account.id, label: account.name }))
	);
</script>

<form
	method="POST"
	{action}
	class="space-y-4"
	use:enhance={() => {
		submitting = true;
		return async ({ result, update }) => {
			unconfirmed = result.type === 'error';
			// The form stays open as typed, with its key.
			if (unconfirmed) behind = true;
			else await update();
			answered = true;
			submitting = false;
			if (result.type === 'success') {
				behind = false;
				onSuccess();
			}
		};
	}}
>
	{#if values.id}
		<input type="hidden" name="id" value={values.id} />
	{:else}
		<FormKey />
	{/if}

	<label class="block text-xs font-medium text-zinc-600">
		{m.savings_goal_form_name_label()}
		<input
			type="text"
			name="name"
			class="mt-1.5 w-full {inputBase}"
			placeholder={m.savings_goal_form_name_placeholder()}
			value={values.name}
			required
		/>
	</label>

	<MoneyInput
		name="targetAmount"
		label={m.savings_goal_form_target_label()}
		labelClass="text-xs font-medium text-zinc-600"
		value={values.targetAmountEuros}
		currency={values.currency}
		allowZero={false}
		allowNegative={false}
	/>

	<div>
		<div class="text-xs font-medium text-zinc-600">{m.savings_goal_form_tracking_label()}</div>
		<div class="mt-1.5 grid grid-cols-2 gap-2">
			<button
				type="button"
				class="rounded-md border px-3 py-2 text-sm font-medium transition-colors {trackingMode ===
				'manual'
					? 'border-inverse bg-inverse text-on-inverse'
					: 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50'}"
				onclick={() => (trackingMode = 'manual')}
			>
				{m.savings_goal_form_tracking_manual()}
			</button>
			<button
				type="button"
				class="rounded-md border px-3 py-2 text-sm font-medium transition-colors {trackingMode ===
				'linked'
					? 'border-inverse bg-inverse text-on-inverse'
					: 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50'}"
				onclick={() => (trackingMode = 'linked')}
			>
				{m.savings_goal_form_tracking_linked()}
			</button>
		</div>
		<input type="hidden" name="trackingMode" value={trackingMode} />
	</div>

	{#if trackingMode === 'linked'}
		<label class="block text-xs font-medium text-zinc-600">
			{m.savings_goal_form_account_label()}
			<div class="mt-1.5">
				<Combobox
					name="netWorthAccountId"
					value={netWorthAccountId}
					onValueChange={(value) => (netWorthAccountId = value)}
					ariaLabel={m.savings_goal_form_account_label()}
					options={accountOptions}
					required
				/>
			</div>
			<span class="mt-1 block text-xs font-normal text-zinc-500">
				{m.savings_goal_form_account_hint()}
			</span>
		</label>
	{:else}
		<MoneyInput
			name="currentAmount"
			label={m.savings_goal_form_current_amount_label()}
			labelClass="text-xs font-medium text-zinc-600"
			value={values.currentAmountEuros}
			currency={values.currency}
			required={false}
			allowZero={true}
			allowNegative={false}
		/>
	{/if}

	{#if showDeadline}
		<label class="block text-xs font-medium text-zinc-600">
			{m.savings_goal_form_deadline_label()}
			<input
				type="date"
				name="targetDate"
				class="mt-1.5 w-full {inputBase}"
				value={values.targetDate}
			/>
		</label>
	{:else}
		<TapLink onclick={() => (showDeadline = true)}>{m.savings_goal_form_add_deadline()}</TapLink>
	{/if}

	{#if unconfirmed || (answered && error)}
		<!-- Announced, not merely coloured — same reason as the dashboard's manual-add modal. -->
		<AlertBanner variant="error">{unconfirmed ? m.form_error_unconfirmed() : error}</AlertBanner>
	{/if}

	<div
		class="flex gap-2 border-t border-zinc-100 pt-3 lg:items-center lg:justify-end lg:border-0 lg:pt-1"
	>
		<TapLink class="flex-1 justify-center lg:flex-none" onclick={onCancel} disabled={submitting}>
			{m.common_cancel()}
		</TapLink>
		<Button type="submit" class="flex-1 lg:flex-none" loading={submitting}>
			{values.id ? m.savings_goal_submit_update() : m.savings_goal_submit_create()}
		</Button>
	</div>
</form>
