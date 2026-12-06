<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';

	/**
	 * « Always categorize "<text>" as <category>? » after a manual correction (#1521). The server
	 * re-derives the rule from the row, so the forms post only the row and then the rule it created.
	 * Mounted keyed on the offer, so a new correction starts from the question again.
	 */
	let {
		offer,
		categoryLabel,
		actionFor
	}: {
		offer: { transactionId: string; matchText: string; category: string };
		categoryLabel: string;
		actionFor: (action: string) => string;
	} = $props();

	type Phase =
		| { step: 'offer' }
		| { step: 'created'; ruleId: string; pastCount: number }
		| { step: 'applied'; appliedCount: number }
		| { step: 'dismissed' };
	let phase = $state<Phase>({ step: 'offer' });
	let busy = $state(false);
	let error = $state<string | null>(null);

	const submit = (onSuccess: (data: Record<string, unknown>) => void) => () => {
		busy = true;
		error = null;
		return async ({ result }: { result: { type: string; data?: Record<string, unknown> } }) => {
			busy = false;
			if (result.type === 'success' && result.data) onSuccess(result.data);
			else
				error =
					typeof result.data?.ruleOfferError === 'string'
						? result.data.ruleOfferError
						: m.rules_error_invalid();
		};
	};
</script>

{#if phase.step !== 'dismissed'}
	<div
		class="grid gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-sm text-zinc-900"
		role="status"
		data-testid="rule-offer"
	>
		{#if phase.step === 'offer'}
			<p>
				{m.transactions_rule_offer_question({ text: offer.matchText, category: categoryLabel })}
			</p>
			<form
				method="POST"
				action={actionFor('createRuleFromCorrection')}
				class="flex flex-wrap gap-2"
				use:enhance={submit((data) => {
					phase = {
						step: 'created',
						ruleId: String(data.ruleId),
						pastCount: Number(data.pastCount)
					};
				})}
			>
				<input type="hidden" name="transactionId" value={offer.transactionId} />
				<Button type="submit" variant="secondary" size="sm" class="max-lg:min-h-12" loading={busy}>
					{m.transactions_rule_offer_create()}
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					class="max-lg:min-h-12"
					onclick={() => (phase = { step: 'dismissed' })}
				>
					{m.transactions_rule_offer_dismiss()}
				</Button>
			</form>
		{:else if phase.step === 'created'}
			<p>
				{m.rules_success_created()}
				{#if phase.pastCount > 0}
					{m.transactions_rule_offer_past({ count: phase.pastCount })}
				{/if}
			</p>
			{#if phase.pastCount > 0}
				<form
					method="POST"
					action={actionFor('applyRuleToPast')}
					class="flex flex-wrap gap-2"
					use:enhance={submit((data) => {
						phase = { step: 'applied', appliedCount: Number(data.appliedCount) };
						// Reload the rows without `update()`, which would replace the page's `form` and
						// with it the offer this card is mounted from.
						void invalidateAll();
					})}
				>
					<input type="hidden" name="ruleId" value={phase.ruleId} />
					<Button
						type="submit"
						variant="secondary"
						size="sm"
						class="max-lg:min-h-12"
						loading={busy}
					>
						{m.transactions_rule_offer_apply()}
					</Button>
				</form>
			{/if}
		{:else}
			<p>{m.rules_success_applied({ count: phase.appliedCount })}</p>
		{/if}
		{#if error}
			<AlertBanner variant="error" size="sm">{error}</AlertBanner>
		{/if}
	</div>
{/if}
