<script lang="ts">
	import { onMount } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import AccountPicker, { type AccountPickerOption } from './AccountPicker.svelte';

	/**
	 * #1207 C2c-3 (#1290), ADR #1206: the statement's account asked as a STEP OF ITS OWN, at both
	 * widths, the third forcing state after the sign (`AmountSignStep`) and the date order.
	 *
	 * Same page as the sign step (owner, 2026-11-06: a blocking question is a page whose heading is
	 * the question; GOV.UK question pages, NN/g wizards): Back at the top, the question as the h1,
	 * the reason it is asked under it, the accounts, nothing else. The accounts are the account
	 * panel's own list drawn in the page (`AccountPicker` `inline`), so its two-line accessible
	 * names, currency muting and « New account » action stay one implementation.
	 *
	 * No default: nothing marked and nothing focused but the heading on arrival, except the answer
	 * in force when the member came back to change it, marked selected. One press answers and
	 * closes; Back answers nothing.
	 */
	let {
		options,
		selectedId = null,
		reason,
		initialFocus = 'list',
		declaredCurrency = null,
		backLabel = m.import_designate_amount_sign_back(),
		onChoose,
		onBack,
		onCreate
	}: {
		options: readonly AccountPickerOption[];
		selectedId?: string | null;
		/** Why the account is asked, from `accountAnswerFor`; absent when no sentence is true. */
		reason?: string;
		/** `footer` on the return from a cancelled creation: the member stood on « New account ». */
		initialFocus?: 'list' | 'footer';
		declaredCurrency?: string | null;
		/** Where Back goes, named: the columns on the designation screen, the form on `/import` (#1369). */
		backLabel?: string;
		onChoose: (accountId: string) => void;
		onBack: () => void;
		onCreate: () => void;
	} = $props();

	let headingEl = $state<HTMLElement | null>(null);
	const reasonId = $props.id();

	onMount(() => {
		window.scrollTo(0, 0);
		if (initialFocus !== 'footer') headingEl?.focus();
	});
</script>

<!-- Escape leaves the step from anywhere in it, as Back does (contradiction pass F6). -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="w-full text-zinc-900"
	data-testid="account-step"
	onkeydown={(event) => {
		if (event.key === 'Escape') onBack();
	}}
>
	<div class="mx-auto flex w-full max-w-[40rem] flex-col px-5 pt-2 pb-8">
		<div class="flex">
			<button
				type="button"
				class="-ml-2 flex min-h-11 items-center gap-1 rounded-lg px-2 text-[15px] font-semibold text-zinc-700"
				onclick={onBack}
			>
				<span aria-hidden="true">‹</span>
				{backLabel}
			</button>
		</div>

		<!-- The reason is the heading's description: the focused heading carries it to a screen reader,
		     which matters most on the currency refusal, no longer announced by a banner (#1376). -->
		<h1
			bind:this={headingEl}
			tabindex="-1"
			aria-describedby={reason ? reasonId : undefined}
			class="mt-3 text-2xl font-semibold outline-none lg:text-3xl"
		>
			{m.import_account_step_title()}
		</h1>
		{#if reason}
			<p id={reasonId} class="mt-2 text-[15px] leading-[22px] text-zinc-600">{reason}</p>
		{/if}

		<div class="mt-5">
			<AccountPicker
				inline
				open
				{options}
				{selectedId}
				{initialFocus}
				{declaredCurrency}
				{onChoose}
				onClose={onBack}
				{onCreate}
			/>
		</div>
	</div>
</div>
