<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import { refreshAll } from '$app/navigation';
	import { enhance } from '$lib/forms/enhance';
	import { formatCents } from '$lib/domain/budget';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import {
		PREFILL_WINDOWS,
		type BudgetProposal,
		type PrefillWindow
	} from '$lib/domain/budgetPrefill';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import { pressable } from '$lib/press';
	import { pressNeutral, pressTransition, transitionHover } from '$lib/styles';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { baseDenomination } from '$lib/money/baseDenomination';

	// « Fill from history » (#1522): the proposal as a list to untick, in the modal and on the empty
	// page alike. Each row posts its name with the amount shown, and the server refuses a save whose
	// amounts moved since (`applyBudgetProposals`).
	let {
		proposals,
		months,
		window,
		error,
		onSaved
	}: {
		proposals: BudgetProposal[];
		/** Full months the proposal read: none means no history yet, not « nothing to change ». */
		months: number;
		window: PrefillWindow;
		error?: string;
		onSaved: (message: string) => void;
	} = $props();

	const baseUnit = $derived(baseDenomination());
	// Ticked by default, except a budget that carries: a new limit restarts its carry (#1456).
	// The initial value on purpose: the page re-mounts this form per window (`{#key}`).
	// svelte-ignore state_referenced_locally
	const picked = new SvelteSet(
		proposals.filter((row) => !row.carries).map((row) => row.categoryName)
	);
	let submitting = $state(false);

	function toggle(name: string, checked: boolean) {
		if (checked) picked.add(name);
		else picked.delete(name);
	}
</script>

<div class="space-y-4">
	<nav aria-label={m.budgets_prefill_window_label()} class="flex items-center gap-2 text-sm">
		<span class="text-zinc-500">{m.budgets_prefill_window_label()}</span>
		{#each PREFILL_WINDOWS as option (option)}
			<a
				href={resolve(`/budgets?fill=${option}` as `/budgets?${string}`)}
				data-sveltekit-replacestate
				data-sveltekit-noscroll
				aria-current={option === window ? 'page' : undefined}
				class="inline-flex min-h-11 items-center rounded-full px-3 tabular-nums {option === window
					? 'bg-inverse text-on-inverse'
					: 'text-zinc-600 hover:bg-zinc-100'}"
			>
				{m.budgets_prefill_months({ count: option })}
			</a>
		{/each}
	</nav>

	{#if proposals.length === 0}
		<p class="text-sm text-zinc-500">
			{months === 0 ? m.budgets_prefill_none() : m.budgets_prefill_up_to_date()}
		</p>
	{:else}
		<form
			method="POST"
			action="?/fill"
			class="space-y-4"
			use:enhance={() => {
				submitting = true;
				return async ({ result, update }) => {
					submitting = false;
					if (result.type === 'success' && typeof result.data?.success === 'string') {
						onSaved(result.data.success);
						return;
					}
					await update();
					// A refused save is the proposal moving under the member: read it again.
					if (result.type === 'failure') await refreshAll();
				};
			}}
		>
			<input type="hidden" name="months" value={window} />
			<ul class="divide-y divide-zinc-100">
				{#each proposals as row (row.categoryName)}
					<li>
						<label
							use:pressable
							class="-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm {transitionHover} {pressTransition} {pressNeutral}"
						>
							<input
								type="checkbox"
								name="pick"
								value="{row.proposedCents}:{row.categoryName}"
								checked={picked.has(row.categoryName)}
								onchange={(event) => toggle(row.categoryName, event.currentTarget.checked)}
								class="size-4 shrink-0 rounded border-zinc-300 text-inverse focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none"
							/>
							<span class="min-w-0 flex-1">
								<span class="block truncate text-zinc-900">
									{categoryDisplayName(row.categoryName)}
								</span>
								{#if row.carries}
									<span class="block text-xs text-zinc-500">{m.budgets_prefill_carry_hint()}</span>
								{:else if row.source === 'recurring'}
									<span class="block text-xs text-zinc-500">
										{m.budgets_prefill_source_recurring()}
									</span>
								{/if}
							</span>
							<span class="shrink-0 text-right tabular-nums">
								<span class="block font-medium text-zinc-900">
									{formatCents(row.proposedCents, getLocale(), baseUnit)}
								</span>
								<span class="block text-xs text-zinc-500">
									{row.currentCents === null
										? m.budgets_prefill_current_none()
										: m.budgets_prefill_current({
												amount: formatCents(row.currentCents, getLocale(), baseUnit)
											})}
								</span>
							</span>
						</label>
					</li>
				{/each}
			</ul>
			{#if error}
				<AlertBanner variant="error">{error}</AlertBanner>
			{/if}
			<div class="flex justify-end border-t border-zinc-100 pt-3">
				<Button
					type="submit"
					class="flex-1 lg:flex-none"
					loading={submitting}
					disabled={picked.size === 0}
				>
					{m.budgets_prefill_submit()}
				</Button>
			</div>
		</form>
	{/if}
</div>
