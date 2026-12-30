<script lang="ts">
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import UndoButton from '$lib/components/ui/UndoButton.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { shownRate } from '$lib/domain/exchangeRate';
	import { focusNeighbour } from '$lib/focus';
	import { enhance } from '$lib/forms/enhance';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	/** What « Remove » or its « Undo » did. It stays in view: the row removed may be far down a page. */
	let {
		outcome
	}: {
		outcome: {
			removeError?: string;
			removed?: { currency: string; date: string; rate: string };
			restored?: object;
		} | null;
	} = $props();

	let undoForm = $state<HTMLFormElement>();
	let undoing = $state(false);
	const locale = getLocale();
</script>

{#if outcome?.removeError || outcome?.removed || outcome?.restored}
	<div class="sticky top-3 z-20">
		{#key outcome}
			{#if outcome.removed}
				{@const { currency, date, rate } = outcome.removed}
				<AlertBanner variant="success" autoDismissMs={Infinity}>
					{m.rates_removed({
						currency,
						rate: shownRate(rate, locale),
						date: formatShortDate(date, locale)
					})}
					{#snippet action()}
						<form
							bind:this={undoForm}
							method="POST"
							action={actionHere(page.url, 'restoreRate')}
							class="flex"
							use:enhance={() => {
								undoing = true;
								const refocus = focusNeighbour(null);
								return async ({ update }) => {
									try {
										await update();
									} finally {
										undoing = false;
										await tick();
										refocus();
									}
								};
							}}
						>
							<input type="hidden" name="currency" value={currency} />
							<input type="hidden" name="date" value={date} />
							<input type="hidden" name="rate" value={rate} />
							<UndoButton busy={undoing} onclick={() => undoForm?.requestSubmit()} />
						</form>
					{/snippet}
				</AlertBanner>
			{:else if outcome.restored}
				<AlertBanner variant="success">{m.rates_restored()}</AlertBanner>
			{:else}
				<AlertBanner variant="error">{outcome.removeError}</AlertBanner>
			{/if}
		{/key}
	</div>
{/if}
