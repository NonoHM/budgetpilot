<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '$lib/forms/enhance';
	import { rowLeave } from '$lib/motion';
	import { cardBase } from '$lib/styles';
	import { formatCents } from '$lib/domain/budget';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import type { YearlyPaymentsView } from '$lib/server/scheduled/yearly';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import CheckRow from '$lib/components/ui/CheckRow.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	/**
	 * Yearly payments found in the history (#1807), to keep or leave out in one go. Only the names
	 * are posted: the server finds the payments again and reads the rest there.
	 */
	let {
		proposals,
		error,
		onAnswered
	}: {
		proposals: YearlyPaymentsView['proposals'];
		error: string | null;
		/** The answer is stored: the card is about to go, and the focus with it. */
		onAnswered: () => Promise<void>;
	} = $props();

	const id = $props.id();
	let open = $state(false);
	let submitting = $state(false);
	let answered = $state(false);
	/** An error from another visit of the dialog is not shown in this one. */
	let sent = $state(false);
	const left = new SvelteSet<string>();
	/** What the dialog shows, still there while it fades after the answer took the proposals away. */
	let shown = $state.raw<YearlyPaymentsView['proposals']>([]);
	const kept = $derived(shown.filter((proposal) => !left.has(proposal.key)).length);

	const found = $derived(
		proposals.length === 1
			? m.bills_yearly_found_one()
			: m.bills_yearly_found_many({ count: proposals.length })
	);

	function show() {
		left.clear();
		sent = false;
		shown = proposals;
		open = true;
	}

	const submit: SubmitFunction = () => {
		submitting = true;
		return async ({ result, update }) => {
			answered = result.type === 'success';
			await update({ reset: false });
			submitting = false;
			sent = true;
			if (result.type !== 'success') return;
			open = false;
			await onAnswered();
			answered = false;
		};
	};
</script>

{#if proposals.length > 0}
	<div
		out:rowLeave={{ dealtWith: answered }}
		data-testid="yearly-proposals"
		class="{cardBase} flex items-center justify-between gap-3 py-2 pr-2 pl-4"
	>
		<p id="{id}-found" class="min-w-0 text-sm font-medium text-zinc-900">{found}</p>
		<Button
			variant="secondary"
			size="sm"
			class="shrink-0 max-lg:min-h-11"
			onclick={show}
			aria-describedby="{id}-found"
		>
			{m.bills_yearly_review()}
		</Button>
	</div>
{/if}

<Modal
	{open}
	title={m.bills_yearly_heading()}
	description={m.bills_yearly_review_hint()}
	busy={submitting}
	onClose={() => (open = false)}
>
	<form method="POST" action="?/answerYearly" class="space-y-4" use:enhance={submit}>
		<ul>
			{#each shown as proposal (proposal.key)}
				{@const on = !left.has(proposal.key)}
				<li>
					<input type="hidden" name="shown" value={proposal.key} />
					<CheckRow
						name="kept"
						value={proposal.key}
						checked={on}
						onchange={(keep) => (keep ? left.delete(proposal.key) : left.add(proposal.key))}
						class="min-h-14 gap-4 py-2.5"
					>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-base {on ? 'text-zinc-900' : 'text-zinc-500'}">
								{proposal.label}
							</span>
							<span class="block text-sm text-zinc-500">
								{m.bills_yearly_around({
									date: formatShortDate(proposal.nextDate, getLocale())
								})}
							</span>
						</span>
						<span
							class="shrink-0 text-base font-medium tabular-nums {on
								? 'text-zinc-900'
								: 'text-zinc-500 line-through'}"
						>
							{formatCents(proposal.amountCents, getLocale(), baseDenomination())}
						</span>
					</CheckRow>
				</li>
			{/each}
		</ul>
		{#if error && sent && !submitting}
			<AlertBanner variant="error" focusOnShow>{error}</AlertBanner>
		{/if}
		<div
			class="sticky -bottom-6 -mx-6 -mb-6 flex justify-end border-t border-zinc-100 bg-white px-6 pt-3 pb-6 lg:-bottom-5 lg:-mx-5 lg:-mb-5 lg:px-5 lg:pb-5"
		>
			<Button type="submit" class="flex-1 tabular-nums lg:flex-none" loading={submitting}>
				{kept > 0 ? m.bills_yearly_submit({ count: kept }) : m.bills_yearly_submit_none()}
			</Button>
		</div>
	</form>
</Modal>
