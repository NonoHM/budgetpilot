<script lang="ts">
	import { SvelteMap } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import { refreshAll } from '$app/navigation';
	import { enhance } from '$lib/forms/enhance';
	import { formatCents } from '$lib/domain/budget';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import {
		type BudgetProposal,
		type PrefillChoice,
		type PrefillWindow
	} from '$lib/domain/budgetPrefill';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import CheckRow from '$lib/components/ui/CheckRow.svelte';
	import { transitionHover } from '$lib/styles';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { baseDenomination } from '$lib/money/baseDenomination';

	// « Fill from history » (#1522): the proposal as a list to untick, in the modal and on the empty
	// page alike. Each row posts its name with the amount and the limit shown, and the server refuses
	// a save where either moved since (`applyBudgetProposals`).
	let {
		proposals,
		months,
		choices,
		uncategorizedCount,
		window,
		error,
		onSaved
	}: {
		proposals: BudgetProposal[];
		/** Full months the proposal read, newest first: none means no history yet, not « nothing to
		 *  change ». */
		months: string[];
		choices: PrefillChoice[];
		uncategorizedCount: number;
		window: PrefillWindow;
		error?: string;
		onSaved: (message: string) => void;
	} = $props();

	const baseUnit = $derived(baseDenomination());
	// Keep explicit choices across windows. Only visible proposals count towards saving.
	const ticks = new SvelteMap<string, boolean>();
	const picked = $derived(proposals.filter((row) => ticks.get(row.categoryName) ?? !row.carries));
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
		ticks.set(name, checked);
	}

	// The pile of the months read, where each row can be given its category.
	const classifyHref = $derived.by(() => {
		const [year, month] = months[0]?.split('-').map(Number) ?? [];
		if (!year) return undefined;
		const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
		return resolve(
			`/transactions?type=classify&from=${months.at(-1)}-01&to=${lastDay}` as `/transactions?${string}`
		);
	});
</script>

<div class="space-y-5">
	{#if choices.length > 1}
		<!-- A period choice, not navigation, so a group. Periods as words, the chosen one in ink (DESIGN.md « Charts sit on the page », Trade Republic). -->
		<div
			role="group"
			aria-label={m.budgets_prefill_window_label()}
			class="flex items-center gap-1 text-sm"
		>
			<span class="pr-2 text-zinc-500">{m.budgets_prefill_window_label()}</span>
			{#each choices as choice (choice.window)}
				<a
					href={resolve(`/budgets?fill=${choice.window}` as `/budgets?${string}`)}
					data-sveltekit-replacestate
					data-sveltekit-noscroll
					aria-current={choice.window === window ? 'page' : undefined}
					class="inline-flex min-h-11 items-center px-2 tabular-nums {transitionHover} {choice.window ===
					window
						? 'font-semibold text-zinc-950'
						: 'text-zinc-500 hover:text-zinc-900'}"
				>
					{m.budgets_prefill_months({ count: choice.months })}
				</a>
			{/each}
		</div>
	{/if}

	{#if uncategorizedCount > 0 && classifyHref}
		<p class="text-sm text-zinc-500" data-testid="prefill-uncategorized">
			{uncategorizedCount === 1
				? m.budgets_prefill_uncategorized_one()
				: m.budgets_prefill_uncategorized_many({ count: uncategorizedCount })}
			<a href={classifyHref} class="underline underline-offset-2 hover:text-zinc-900">
				{m.transactions_classify_cta()}
			</a>
		</p>
	{/if}

	{#if proposals.length === 0}
		<p class="text-sm text-zinc-500">
			{months.length === 0 ? m.budgets_prefill_none() : m.budgets_prefill_up_to_date()}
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
							{@const on = picked.includes(row)}
							<li>
								<CheckRow
									name="pick"
									value="{row.proposedCents}:{row.currentCents ?? 'new'}:{row.categoryName}"
									checked={on}
									onchange={(kept) => toggle(row.categoryName, kept)}
									class="min-h-14 gap-4 py-2.5"
								>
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
								</CheckRow>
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
					disabled={picked.length === 0}
				>
					{m.budgets_prefill_submit({ count: picked.length })}
				</Button>
			</div>
		</form>
	{/if}
</div>
