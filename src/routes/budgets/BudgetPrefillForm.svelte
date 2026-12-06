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
	import Icon from '$lib/components/ui/Icon.svelte';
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

	// A heading says « new » once, rather than each row repeating « No budget yet ».
	const groups = $derived(
		// Changes first: a limit the member already set, often lowered, needs the eye most.
		[
			{
				label: m.budgets_prefill_group_changed(),
				rows: proposals.filter((r) => r.currentCents !== null)
			},
			{
				label: m.budgets_prefill_group_new(),
				rows: proposals.filter((r) => r.currentCents === null)
			}
		].filter((group) => group.rows.length > 0)
	);

	function toggle(name: string, checked: boolean) {
		if (checked) picked.add(name);
		else picked.delete(name);
	}
</script>

<div class="space-y-5">
	<!-- A period choice, not navigation, so a group. Periods as words, the chosen one in ink (DESIGN.md « Charts sit on the page », Trade Republic). -->
	<div
		role="group"
		aria-label={m.budgets_prefill_window_label()}
		class="flex items-center gap-1 text-sm"
	>
		<span class="pr-2 text-zinc-500">{m.budgets_prefill_window_label()}</span>
		{#each PREFILL_WINDOWS as option (option)}
			<a
				href={resolve(`/budgets?fill=${option}` as `/budgets?${string}`)}
				data-sveltekit-replacestate
				data-sveltekit-noscroll
				aria-current={option === window ? 'page' : undefined}
				class="inline-flex min-h-11 items-center px-2 tabular-nums {transitionHover} {option ===
				window
					? 'font-semibold text-zinc-950'
					: 'text-zinc-500 hover:text-zinc-900'}"
			>
				{m.budgets_prefill_months({ count: option })}
			</a>
		{/each}
	</div>

	{#if proposals.length === 0}
		<p class="text-sm text-zinc-500">
			{months === 0 ? m.budgets_prefill_none() : m.budgets_prefill_up_to_date()}
		</p>
	{:else}
		<form
			method="POST"
			action="?/fill"
			class="space-y-6"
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
			{#each groups as group, index (group.label)}
				<div role="group" aria-labelledby="prefill-group-{index}">
					<h3 id="prefill-group-{index}" class="pb-1 text-xs font-semibold text-zinc-600">
						{group.label}
					</h3>
					<ul>
						{#each group.rows as row (row.categoryName)}
							{@const on = picked.has(row.categoryName)}
							<!-- The whole row is the target; the native box stays for the form and the
							     screen reader, drawn as a round check at the thumb's side. -->
							<li>
								<label
									use:pressable
									class="-mx-3 flex min-h-14 cursor-pointer items-center gap-4 rounded-xl px-3 py-2.5 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-zinc-400 {transitionHover} {pressTransition} {pressNeutral}"
								>
									<input
										type="checkbox"
										name="pick"
										value="{row.proposedCents}:{row.categoryName}"
										checked={on}
										onchange={(event) => toggle(row.categoryName, event.currentTarget.checked)}
										class="sr-only"
									/>
									<span class="min-w-0 flex-1">
										<span class="block truncate text-base {on ? 'text-zinc-900' : 'text-zinc-500'}">
											{categoryDisplayName(row.categoryName)}
										</span>
										{#if row.carries}
											<span class="block text-sm text-zinc-500">
												{m.budgets_prefill_carry_hint()}
											</span>
										{:else if row.source === 'recurring'}
											<span class="block text-sm text-zinc-500">
												{m.budgets_prefill_source_recurring()}
											</span>
										{/if}
									</span>
									<span class="shrink-0 text-right tabular-nums">
										<span
											class="block text-base font-medium {on
												? 'text-zinc-900'
												: 'text-zinc-500 line-through'}"
										>
											{formatCents(row.proposedCents, getLocale(), baseUnit)}
										</span>
										{#if row.currentCents !== null}
											<span class="block text-sm text-zinc-500">
												{m.budgets_prefill_current({
													amount: formatCents(row.currentCents, getLocale(), baseUnit)
												})}
											</span>
										{/if}
									</span>
									<span
										aria-hidden="true"
										class="grid size-6 shrink-0 place-items-center rounded-full {transitionHover} {on
											? 'bg-zinc-900 text-surface'
											: 'border-[1.5px] border-zinc-500'}"
									>
										{#if on}<Icon name="check" class="size-4" />{/if}
									</span>
								</label>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
			{#if error}
				<AlertBanner variant="error">{error}</AlertBanner>
			{/if}
			<!-- Sticky in the dialog only: on the page the bottom tab bar would cover it at 390. -->
			<div
				class="flex justify-end in-[[role=dialog]]:sticky in-[[role=dialog]]:-bottom-6 in-[[role=dialog]]:-mx-6 in-[[role=dialog]]:border-t in-[[role=dialog]]:border-zinc-100 in-[[role=dialog]]:bg-white in-[[role=dialog]]:px-6 in-[[role=dialog]]:pt-3 in-[[role=dialog]]:pb-6 lg:in-[[role=dialog]]:-bottom-5 lg:in-[[role=dialog]]:-mx-5 lg:in-[[role=dialog]]:px-5 lg:in-[[role=dialog]]:pb-5"
			>
				<Button
					type="submit"
					class="flex-1 lg:flex-none"
					loading={submitting}
					disabled={picked.size === 0}
				>
					{m.budgets_prefill_submit({ count: picked.size })}
				</Button>
			</div>
		</form>
	{/if}
</div>
