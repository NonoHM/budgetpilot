<script lang="ts">
	import { fitRowFontSize, textEms } from '$lib/domain/textFit';
	import RollingAmount from '$lib/components/ui/RollingAmount.svelte';
	import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
	import LeftOutNotice from '$lib/components/ui/LeftOutNotice.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { formatCents, formatBudgetDelta } from '$lib/money/display';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import Modal from '$lib/components/Modal.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import CheckboxField from '$lib/components/ui/CheckboxField.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Combobox from '$lib/components/ui/Combobox.svelte';
	import BudgetStatusCard from '$lib/components/ui/BudgetStatusCard.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import {
		cardBase,
		headerAction,
		headerActions,
		pageShell,
		pageTitle,
		sectionTitle
	} from '$lib/styles';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { ActionData, PageData } from './$types';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import BudgetPrefillForm from './BudgetPrefillForm.svelte';
	import PrefillLeftOut from './PrefillLeftOut.svelte';
	import { DEFAULT_PREFILL_WINDOW } from '$lib/domain/budgetPrefill';
	import { formatMonthRange } from '$lib/domain/dateFormat';
	import Icon from '$lib/components/ui/Icon.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// #1451: every figure here is a total, in the member's base; a budget is written in it too.
	const baseUnit = $derived(baseDenomination());

	// Anything to list: a budget in the base, or one kept in an old base (#1478).
	const listed = $derived(data.budgets.length > 0 || data.otherBudgets.length > 0);

	let showCreateModal = $state(false);
	let editingBudget = $state<{
		id: string;
		categoryName: string;
		amountEuros: string;
		carry: boolean;
	} | null>(null);
	let createCarry = $state(false);
	let deletingBudget = $state<{ id: string; categoryName: string } | null>(null);
	let createSubmitting = $state(false);
	let updateSubmitting = $state(false);
	let deleteSubmitting = $state(false);
	// #1522: the save leaves `?fill=`, so its message is kept here rather than in `form`.
	let prefillSaved = $state<string | null>(null);

	// #1787: the months really averaged, which a short history makes fewer than the window asked for.
	const prefillDescription = $derived.by(() => {
		const months = data.prefill?.months ?? [];
		if (months.length === 0) return m.budgets_prefill_description();
		return m.budgets_prefill_description_months({
			months: formatMonthRange(months.at(-1)!, months[0], getLocale())
		});
	});

	function closePrefill() {
		return goto(resolve('/budgets'), { replace: true, reset: false });
	}

	async function onPrefillSaved(message: string) {
		prefillSaved = message;
		await goto(resolve('/budgets'), { replace: true, reset: false, refreshAll: true });
	}

	// #1561: the budget a refused save ran into. Opening it answers the refusal, so the message goes.
	let answeredForm = $state.raw<ActionData>(null);
	const formError = $derived(form !== answeredForm ? form?.error : undefined);
	const budgetInTheWay = $derived.by(() => {
		const id = form && 'existingBudgetId' in form ? form.existingBudgetId : undefined;
		return typeof id === 'string' ? toEdit(id) : null;
	});

	function toEdit(id: string) {
		const budget = data.budgets.find((b) => b.id === id);
		if (budget) {
			const { categoryName, amountEuros, carryFromMonth } = budget;
			return { id, categoryName, amountEuros, carry: carryFromMonth !== null };
		}
		// Kept in an old base (#1478): its amount means nothing in the new one, so none is prefilled.
		const other = data.otherBudgets.find((b) => b.id === id);
		return other ? { id, categoryName: other.categoryName, amountEuros: '', carry: false } : null;
	}

	function openBudgetInTheWay() {
		editingBudget = budgetInTheWay;
		showCreateModal = false;
		answeredForm = form;
	}

	const totalLimitCents = $derived(data.budgets.reduce((s, b) => s + b.availableCents, 0));
	const totalSpentCents = $derived(data.budgets.reduce((s, b) => s + b.spentCents, 0));
	const totalPercent = $derived(
		totalLimitCents > 0 ? Math.min(Math.round((totalSpentCents / totalLimitCents) * 100), 100) : 0
	);
	const totalDelta = $derived(formatBudgetDelta(totalSpentCents, totalLimitCents, baseUnit));
	// The two totals share the phone band's width, 1 rem apart, and shrink together (#1744).
	const totalsTexts = $derived(
		[totalSpentCents, totalLimitCents].map((cents) => formatCents(cents, getLocale(), baseUnit))
	);
	const totalsSize = $derived(fitRowFontSize(1.125, totalsTexts, '1rem'));
	const totalsEms = $derived(totalsTexts.reduce((sum, text) => sum + textEms(text), 0));
	// Where the two would go under 12 px, they take a line each, both from the left.
	const totalsStack = $derived(
		totalsEms > 23
			? '@max-[480px]:flex-col @max-[480px]:items-start @max-[480px]:text-left'
			: totalsEms > 17.5
				? '@max-[316px]:flex-col @max-[316px]:items-start @max-[316px]:text-left'
				: ''
	);

	function formatCurrentMonth(month: string): string {
		const [year, m] = month.split('-');
		return new Date(Number(year), Number(m) - 1, 1).toLocaleDateString(getLocale(), {
			month: 'long',
			year: 'numeric'
		});
	}
</script>

{#snippet prefillForm()}
	{#if data.prefill}
		<BudgetPrefillForm
			proposals={data.prefill.proposals}
			months={data.prefill.months}
			choices={data.prefill.choices}
			uncategorizedCount={data.prefill.uncategorizedCount}
			window={data.prefill.window}
			error={form && 'fill' in form ? form.error : undefined}
			onSaved={onPrefillSaved}
		/>
	{/if}
{/snippet}

{#snippet saveError()}
	{#if formError}
		<AlertBanner variant="error">
			{formError}
			{#if budgetInTheWay}
				<button
					type="button"
					class="ml-1 underline underline-offset-2"
					onclick={openBudgetInTheWay}
				>
					{m.budgets_error_exists_action()}
				</button>
			{/if}
		</AlertBanner>
	{/if}
{/snippet}

<svelte:head>
	<title>{m.budgets_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-4xl space-y-6">
		<!-- Page-level feedback: the error clause is gated to skip while a modal is open, since
		     each modal below already shows its own contextual AlertBanner for the same form.error
		     — without this, both would mount role="alert" simultaneously for the same message,
		     double-announcing it to screen readers. A « Fill from history » failure shows in the
		     proposal when it is on screen (#1522). Success needs no gating: every modal below
		     already closes itself on success before this banner would render. -->
		{#if formError && !(form && 'fill' in form && data.prefill) && !showCreateModal && !editingBudget && !deletingBudget}
			<AlertBanner variant="error">{formError}</AlertBanner>
		{/if}
		{#if form?.success || prefillSaved}
			<AlertBanner variant="success">{form?.success ?? prefillSaved}</AlertBanner>
		{/if}

		<!-- En-tête -->
		<div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
			<div>
				<h1 class={pageTitle}>{m.nav_budgets()}</h1>
				<p class="mt-1 text-sm text-zinc-500">
					{m.budgets_subtitle({ month: formatCurrentMonth(data.currentMonth) })}
				</p>
				<LeftOutNotice leftOut={data.leftOut} converted={data.converted} class="mt-1" />
			</div>
			<!-- #1223: shown on the same condition as before, so an empty page keeps one lime action, its
			     empty-state call to action. -->
			{#if listed}
				<div data-header-actions class={headerActions}>
					<Button
						size="sm"
						variant="secondary"
						class={headerAction}
						href={resolve(`/budgets?fill=${DEFAULT_PREFILL_WINDOW}` as `/budgets?${string}`)}
						data-sveltekit-replacestate
						data-sveltekit-noscroll
					>
						{m.budgets_prefill_action()}
					</Button>
					<Button size="sm" class={headerAction} onclick={() => (showCreateModal = true)}>
						{m.budgets_new()}
					</Button>
				</div>
			{/if}
		</div>

		{#if !listed}
			{#snippet emptyIcon()}
				<Icon name="budgets" class="h-5 w-5 text-zinc-400" />
			{/snippet}
			<!-- #1522: with history, the proposal IS the empty page: one lime action, no click to find it.
			     Typing a budget by hand stays one tap away. -->
			{#if data.prefill && data.prefill.proposals.length > 0}
				<section aria-labelledby="prefill-heading" class="{cardBase} space-y-1 p-5">
					<h2 id="prefill-heading" class="{sectionTitle} text-zinc-900">
						{m.budgets_prefill_action()}
					</h2>
					<p class="text-sm text-zinc-500">{prefillDescription}</p>
					{@render prefillForm()}
					<div class="flex justify-center pt-2 lg:justify-end">
						<Button size="sm" variant="ghost" onclick={() => (showCreateModal = true)}>
							{m.budgets_new()}
						</Button>
					</div>
				</section>
			{:else}
				{#snippet leftOut()}
					{#if data.prefill}
						<PrefillLeftOut count={data.prefill.uncategorizedCount} months={data.prefill.months} />
					{/if}
				{/snippet}
				<EmptyState
					icon={emptyIcon}
					detail={data.prefill?.uncategorizedCount ? leftOut : undefined}
					title={m.budgets_empty_heading()}
					description={m.budgets_empty_description()}
					ctaLabel={m.budgets_empty_cta()}
					onCtaClick={() => (showCreateModal = true)}
				/>
			{/if}
		{:else if data.budgets.length > 0}
			<!-- Bandeau total (mobile) -->
			<div class="{cardBase} @container p-5 lg:hidden">
				<div class="flex items-end justify-between gap-x-4 gap-y-2 text-right {totalsStack}">
					<div class="text-left">
						<div class="text-xs text-zinc-500">
							{m.budgets_spent_budgeted()}
						</div>
						<div
							class="mt-0.5 text-lg font-semibold text-zinc-900 tabular-nums"
							style:font-size={totalsSize}
						>
							<RollingAmount
								cents={totalSpentCents}
								text={formatCents(totalSpentCents, getLocale(), baseUnit)}
							/>
						</div>
					</div>
					<div data-budget-total>
						<div class="text-xs text-zinc-500">
							{m.budgets_total_budget()}
						</div>
						<div
							class="mt-0.5 text-lg font-semibold text-zinc-900 tabular-nums"
							style:font-size={totalsSize}
						>
							<RollingAmount
								cents={totalLimitCents}
								text={formatCents(totalLimitCents, getLocale(), baseUnit)}
							/>
						</div>
					</div>
				</div>
				<ProgressBar class="mt-3" percent={totalPercent} tone="neutral" />
				<div class="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
					<span class="text-zinc-500">{m.budgets_percent_used({ percent: totalPercent })}</span>
					<span
						class="font-medium tabular-nums"
						class:text-emerald-600={totalDelta.tone === 'positive'}
						class:text-amber-600={totalDelta.tone === 'warning'}
						class:text-rose-600={totalDelta.tone === 'danger'}
					>
						{totalDelta.text}
					</span>
				</div>
			</div>

			<!-- Bandeau total (desktop) -->
			<div
				class="hidden flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-zinc-200 bg-zinc-50/70 px-5 py-4 lg:flex"
			>
				<div>
					<div class="text-xs text-zinc-500">
						{m.budgets_spent_budgeted()}
					</div>
					<div class="mt-0.5 text-lg font-semibold text-zinc-900 tabular-nums">
						<RollingAmount
							cents={totalSpentCents}
							text={formatCents(totalSpentCents, getLocale(), baseUnit)}
						/>
					</div>
				</div>
				<div class="hidden h-8 w-px bg-zinc-200 sm:block"></div>
				<div>
					<div class="text-xs text-zinc-500">
						{m.budgets_total_budget()}
					</div>
					<div class="mt-0.5 text-lg font-semibold text-zinc-900 tabular-nums">
						<RollingAmount
							cents={totalLimitCents}
							text={formatCents(totalLimitCents, getLocale(), baseUnit)}
						/>
					</div>
				</div>
				<div class="ml-auto max-w-[240px] flex-1">
					<div class="flex items-baseline justify-between text-xs">
						<span class="text-zinc-500">{m.budgets_percent_used({ percent: totalPercent })}</span>
						<span
							class="font-medium tabular-nums"
							class:text-emerald-600={totalDelta.tone === 'positive'}
							class:text-amber-600={totalDelta.tone === 'warning'}
							class:text-rose-600={totalDelta.tone === 'danger'}
						>
							{totalDelta.text}
						</span>
					</div>
					<ProgressBar class="mt-1.5" percent={totalPercent} tone="neutral" />
				</div>
			</div>

			<!-- One list at every width (#1295): the same card and « ⋮ » menu at 390 and 1280. -->
			<div class="grid gap-3 lg:grid-cols-2">
				{#each data.budgets as budget (budget.id)}
					<ListCard
						menuLabel={m.common_actions_for({ name: categoryDisplayName(budget.categoryName) })}
						menuItems={[
							{
								label: m.common_edit(),
								onSelect: () => (editingBudget = toEdit(budget.id))
							},
							{
								label: m.common_delete(),
								danger: true,
								onSelect: () =>
									(deletingBudget = { id: budget.id, categoryName: budget.categoryName })
							}
						]}
					>
						<BudgetStatusCard
							variant="plain"
							showBadge
							categoryLabel={categoryDisplayName(budget.categoryName)}
							spentCents={budget.spentCents}
							limitCents={budget.availableCents}
							carriedCents={budget.carriedCents}
						></BudgetStatusCard>
					</ListCard>
				{/each}
			</div>
		{/if}

		<!-- #1478, #1564: budgets kept in an old base, in their own currency, out of the totals above.
		     Editing one rewrites it in the base, which is how it moves. -->
		{#if data.otherBudgets.length > 0}
			<section aria-labelledby="other-budgets" class="space-y-3">
				<div>
					<h2 id="other-budgets" class="{sectionTitle} text-zinc-900">
						{m.budgets_other_currency_heading()}
					</h2>
					<p class="mt-1 text-xs text-zinc-500">
						{m.budgets_other_currency_hint({ currency: baseUnit.currency })}
					</p>
				</div>
				<div class="grid gap-3 lg:grid-cols-2">
					{#each data.otherBudgets as budget (budget.id)}
						<ListCard
							menuLabel={m.common_actions_for({ name: categoryDisplayName(budget.categoryName) })}
							menuItems={[
								{
									label: m.common_edit(),
									onSelect: () => (editingBudget = toEdit(budget.id))
								},
								{
									label: m.common_delete(),
									danger: true,
									onSelect: () =>
										(deletingBudget = { id: budget.id, categoryName: budget.categoryName })
								}
							]}
						>
							<div class="flex items-baseline justify-between gap-3">
								<span class="truncate text-sm font-medium text-zinc-900">
									{categoryDisplayName(budget.categoryName)}
								</span>
								<span class="shrink-0 text-sm text-zinc-500 tabular-nums">
									{formatCents(budget.amountCents, getLocale(), budget)}
								</span>
							</div>
						</ListCard>
					{/each}
				</div>
			</section>
		{/if}
	</section>
</main>

<!-- #1522: Fill from history, opened by its link. -->
{#if data.prefill?.requested && listed}
	<Modal
		open={true}
		title={m.budgets_prefill_action()}
		description={prefillDescription}
		onClose={closePrefill}
	>
		{@render prefillForm()}
	</Modal>
{/if}

<!-- Modale — créer un budget -->
{#if showCreateModal}
	<Modal
		open={true}
		title={m.budgets_modal_create_title()}
		description={m.budgets_modal_description()}
		variant="compact"
		onClose={() => (showCreateModal = false)}
	>
		<!-- Titre mobile visible : le header par défaut de Modal passe sr-only sous lg
		     (cf. variant="compact"). Marqué aria-hidden pour éviter un double-discours
		     avec ce header sr-only, qui porte déjà le nom accessible du dialogue. -->
		<p class="mb-1 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
			{m.budgets_modal_create_title()}
		</p>
		<p class="mb-4 text-sm text-zinc-500 lg:hidden" aria-hidden="true">
			{m.budgets_modal_description()}
		</p>
		<form
			method="POST"
			action="?/create"
			class="space-y-4"
			use:enhance={() => {
				createSubmitting = true;
				return async ({ result, update }) => {
					await update();
					createSubmitting = false;
					if (result.type === 'success') {
						showCreateModal = false;
						createCarry = false;
					}
				};
			}}
		>
			<div>
				<label class="block text-xs font-medium text-zinc-600">
					{m.budgets_field_category()}
					<div class="mt-1.5">
						<Combobox
							name="category"
							placeholder={m.budgets_field_category_placeholder()}
							ariaLabel={m.budgets_field_category()}
							required
							triggerClass="!bg-zinc-50 lg:!bg-white"
							options={data.categoryOptions.map((c) => ({
								value: c,
								label: categoryDisplayName(c)
							}))}
						/>
					</div>
				</label>
			</div>
			<MoneyInput
				name="amount"
				label={m.budgets_field_amount()}
				labelClass="text-xs font-medium text-zinc-600"
				placeholder="250,00"
				allowZero={false}
				allowNegative={false}
				currency={baseUnit.currency}
				inputClass="!bg-zinc-50 placeholder:text-zinc-400 lg:!bg-white"
			/>
			<CheckboxField name="carry" label={m.budgets_field_carry()} bind:checked={createCarry} />
			{@render saveError()}
			<div
				class="flex gap-2 border-t border-zinc-100 pt-3 lg:items-center lg:justify-end lg:border-0 lg:pt-1"
			>
				<TapLink
					class="flex-1 justify-center lg:flex-none"
					onclick={() => (showCreateModal = false)}
					disabled={createSubmitting}
				>
					{m.common_cancel()}
				</TapLink>
				<Button type="submit" class="flex-1 lg:flex-none" loading={createSubmitting}>
					{m.common_save()}
				</Button>
			</div>
		</form>
	</Modal>
{/if}

<!-- Modale — modifier un budget -->
{#if editingBudget}
	<Modal
		open={true}
		title={m.budgets_modal_update_title()}
		description={m.budgets_modal_description()}
		variant="compact"
		onClose={() => (editingBudget = null)}
	>
		<!-- Titre mobile visible : le header par défaut de Modal passe sr-only sous lg
		     (cf. variant="compact"). Marqué aria-hidden pour éviter un double-discours
		     avec ce header sr-only, qui porte déjà le nom accessible du dialogue. -->
		<p class="mb-1 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
			{m.budgets_modal_update_title()}
		</p>
		<p class="mb-4 text-sm text-zinc-500 lg:hidden" aria-hidden="true">
			{m.budgets_modal_description()}
		</p>
		<form
			method="POST"
			action="?/update"
			class="space-y-4"
			use:enhance={() => {
				updateSubmitting = true;
				return async ({ result, update }) => {
					await update();
					updateSubmitting = false;
					if (result.type === 'success') editingBudget = null;
				};
			}}
		>
			<input type="hidden" name="id" value={editingBudget.id} />
			<div>
				<label class="block text-xs font-medium text-zinc-600">
					{m.budgets_field_category()}
					<div class="mt-1.5">
						<Combobox
							name="category"
							value={editingBudget.categoryName}
							ariaLabel={m.budgets_field_category()}
							required
							triggerClass="!bg-zinc-50 lg:!bg-white"
							options={data.categoryOptions.map((c) => ({
								value: c,
								label: categoryDisplayName(c)
							}))}
						/>
					</div>
				</label>
			</div>
			<MoneyInput
				name="amount"
				label={m.budgets_field_amount()}
				labelClass="text-xs font-medium text-zinc-600"
				value={editingBudget.amountEuros}
				allowZero={false}
				allowNegative={false}
				currency={baseUnit.currency}
				inputClass="!bg-zinc-50 placeholder:text-zinc-400 lg:!bg-white"
			/>
			<CheckboxField
				name="carry"
				label={m.budgets_field_carry()}
				bind:checked={editingBudget.carry}
			/>
			{@render saveError()}
			<div
				class="flex gap-2 border-t border-zinc-100 pt-3 lg:items-center lg:justify-end lg:border-0 lg:pt-1"
			>
				<TapLink
					class="flex-1 justify-center lg:flex-none"
					onclick={() => (editingBudget = null)}
					disabled={updateSubmitting}
				>
					{m.common_cancel()}
				</TapLink>
				<Button type="submit" class="flex-1 lg:flex-none" loading={updateSubmitting}>
					{m.budgets_submit_update()}
				</Button>
			</div>
		</form>
	</Modal>
{/if}

<!-- ConfirmDialog — supprimer un budget -->
{#if deletingBudget}
	<form
		method="POST"
		action="?/delete"
		use:enhance={() => {
			deleteSubmitting = true;
			return async ({ result, update }) => {
				await update();
				deleteSubmitting = false;
				if (result.type === 'success') deletingBudget = null;
			};
		}}
	>
		<input type="hidden" name="id" value={deletingBudget.id} />
		<ConfirmDialog
			open={true}
			title={m.budgets_delete_confirm_title({
				name: categoryDisplayName(deletingBudget.categoryName)
			})}
			confirmLabel={m.common_delete()}
			tone="danger"
			confirmLoading={deleteSubmitting}
			onClose={() => (deletingBudget = null)}
		>
			<p class="text-sm text-zinc-600">
				{m.budgets_delete_confirm_body()}
			</p>
			{#if formError}
				<AlertBanner variant="error" class="mt-2">{formError}</AlertBanner>
			{/if}
		</ConfirmDialog>
	</form>
{/if}
