<script lang="ts">
	import { resolve } from '$app/paths';
	import LeftOutNotice from '$lib/components/ui/LeftOutNotice.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { fitFontSize } from '$lib/domain/textFit';
	import { formatCents } from '$lib/domain/budget';
	import {
		computeNetWorthTotal,
		computeNegativeBalanceTotal,
		negativeBalanceDisplayCents,
		buildNetWorthAssetBreakdown,
		isLinkableNetWorthAccountType,
		NET_WORTH_ACCOUNT_TYPES
	} from '$lib/domain/netWorth';
	import type { NetWorthAccountType } from '$lib/domain/netWorth';
	import { netWorthAccountTypeLabel } from '$lib/domain/netWorthLabels';
	import { NET_WORTH_TYPE_COLORS } from '$lib/domain/colors';
	import LoanFields from '$lib/components/net-worth/LoanFields.svelte';
	import { formatMonthLabel } from '$lib/domain/dateFormat';
	import { loanSchedule } from '$lib/domain/loan';
	import Modal from '$lib/components/Modal.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import NetWorthChart from '$lib/components/ui/NetWorthChart.svelte';
	import DonutChart from '$lib/components/ui/DonutChart.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import SavingsGoalsSection from '$lib/components/SavingsGoalsSection.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import CurrencyPicker from '$lib/components/ui/CurrencyPicker.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { headerAction, headerActions, inputBase, pageShell, pageTitle } from '$lib/styles';
	import Badge from '$lib/components/ui/Badge.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const typeOptions = NET_WORTH_ACCOUNT_TYPES.map((type) => ({
		value: type,
		label: netWorthAccountTypeLabel(type)
	}));

	// #1451: the totals are in the pair the server added them in; an account row in its own.
	const totalsUnit = $derived(data.totalsCurrency ?? baseDenomination());
	// The curve point being read replaces the total in the headline (#1295, Trade Republic).
	let reading = $state<{ totalCents: number } | null>(null);
	const totalCents = $derived(computeNetWorthTotal(data.totalsAccounts, data.totalsCurrency));
	// The view switch keeps its 6 rem beside the total, which shrinks past that (#1744).
	const totalSize = $derived(
		fitFontSize(
			1.875,
			[totalCents, reading?.totalCents ?? totalCents].map((cents) =>
				formatCents(cents, getLocale(), totalsUnit)
			),
			'6rem'
		)
	);
	const negativeBalanceTotalCents = $derived(
		computeNegativeBalanceTotal(data.totalsAccounts, data.totalsCurrency)
	);
	const assetBreakdown = $derived(
		buildNetWorthAssetBreakdown(data.totalsAccounts, data.totalsCurrency)
	);
	const assetsTotalCents = $derived(
		assetBreakdown.reduce((sum, entry) => sum + entry.totalCents, 0)
	);
	const assetDonutSegments = $derived(
		assetBreakdown.map((entry) => ({
			label: netWorthAccountTypeLabel(entry.type),
			color: NET_WORTH_TYPE_COLORS[entry.type],
			pct: entry.pct
		}))
	);
	const assetDonutMeta = $derived(
		`${formatCents(assetsTotalCents, getLocale(), totalsUnit)} · ${
			assetBreakdown.length > 1
				? m.net_worth_assets_type_count_many({ count: assetBreakdown.length })
				: m.net_worth_assets_type_count_one({ count: assetBreakdown.length })
		}`
	);

	let netWorthView = $state<'curve' | 'donut'>('curve');

	let showCreateModal = $state(false);
	let createType = $state<NetWorthAccountType>(typeOptions[0].value as NetWorthAccountType);
	// #1451: a new account is in the member's base unless they pick another.
	let createCurrency = $state('');
	let createConnectToTransactions = $state(false);
	let editingAccount = $state<{
		id: string;
		name: string;
		type: NetWorthAccountType;
		balanceEuros: string;
		currency: string;
	} | null>(null);
	let editConnectToTransactions = $state(false);
	let deletingAccount = $state<{ id: string; name: string } | null>(null);
	let createSubmitting = $state(false);
	let updateSubmitting = $state(false);
	let deleteSubmitting = $state(false);

	function openCreateModal() {
		createType = typeOptions[0].value as NetWorthAccountType;
		createConnectToTransactions = false;
		createCurrency = data.totalsCurrency.currency;
		showCreateModal = true;
	}

	function openEditModal(account: {
		id: string;
		name: string;
		type: NetWorthAccountType;
		balanceEuros: string;
		currency: string;
	}) {
		editingAccount = account;
		editConnectToTransactions = data.manualAccountNetWorthAccountId === account.id;
	}

	// MOCK
	const MOCK = { paymentCents: 110920, ratePpm: 30000, firstDueDate: '2026-01-05' };
	const isLoan = (account: { name: string; type: string }) =>
		account.type === 'debt' && account.name.startsWith('Prêt');
	const mockSchedule = (cents: number) => loanSchedule(cents, todayIso, MOCK)!;
	let createBalance = $state('');
	const DETECTED = { label: 'PRET IMMO CIC', amountCents: 110920, input: '1109,20' };
	const EMPTY = { payment: '', end: '', rate: '', next: '2027-01-05', know: 'end' as const };

	const todayIso = new Date().toISOString().slice(0, 10);

	function toneClass(cents: number): string {
		if (cents > 0) return 'text-emerald-600';
		if (cents < 0) return 'text-rose-600';
		return 'text-zinc-500';
	}
</script>

<svelte:head>
	<title>{m.net_worth_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-4xl space-y-6">
		<div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
			<div>
				<h1 class={pageTitle}>{m.nav_net_worth()}</h1>
				<p class="mt-1 text-sm text-zinc-500">{m.net_worth_subtitle()}</p>
			</div>
			{#if data.accounts.length > 0}
				<div data-header-actions class={headerActions}>
					<Button size="sm" class={headerAction} onclick={openCreateModal}>
						{m.net_worth_new()}
					</Button>
				</div>
			{/if}
		</div>

		<!-- Gated to skip while a modal is open: each modal below already shows its own
		     contextual AlertBanner for the same form.error — without this, both would mount
		     role="alert" simultaneously for the same message, double-announcing it to screen
		     readers. Success needs no gating: every modal below already closes itself on success
		     before this banner would render. -->
		{#if form?.error && !showCreateModal && !editingAccount && !deletingAccount}
			<AlertBanner variant="error">{form.error}</AlertBanner>
		{/if}
		{#if form?.success}
			<AlertBanner variant="success">{form.success}</AlertBanner>
		{/if}

		{#if data.accounts.length === 0}
			{#snippet emptyIcon()}
				<Icon name="net-worth" class="h-5 w-5 text-zinc-400" />
			{/snippet}
			<EmptyState
				icon={emptyIcon}
				title={m.net_worth_empty_heading()}
				description={m.net_worth_empty_description()}
				ctaLabel={m.net_worth_empty_cta()}
				onCtaClick={openCreateModal}
			/>

			<SavingsGoalsSection
				goals={data.savingsGoals}
				linkableAccounts={data.linkableAccounts}
				error={form && 'error' in form ? form.error : undefined}
			/>
		{:else}
			<!-- The total and the curve sit on the page, no card (#1295, owner; Trade Republic, Revolut):
			     the curve gets the screen's width. The accounts and goals below stay cards. -->
			<div>
				<div class="@container flex items-start justify-between gap-3">
					<div>
						<div class="text-sm text-zinc-500">
							{m.net_worth_total_label()}
						</div>
						<!-- #1481: no account counted, so the total would read 0 right after the member
						     created one. The left-out line says why in its place. -->
						{#if data.totalsAccounts.length === 0 && data.leftOut.count > 0}
							<LeftOutNotice
								leftOut={data.leftOut}
								converted={data.converted}
								lead={totalsUnit.currency}
								class="mt-1"
							/>
						{:else}
							<div
								data-net-worth-headline
								class="mt-0.5 text-3xl leading-9 font-semibold tabular-nums {toneClass(
									reading?.totalCents ?? totalCents
								)}"
								style:font-size={totalSize}
							>
								{formatCents(reading?.totalCents ?? totalCents, getLocale(), totalsUnit)}
							</div>
							<LeftOutNotice leftOut={data.leftOut} converted={data.converted} class="mt-1" />
						{/if}
					</div>
					<SegmentedControl
						options={[
							{ value: 'curve', label: m.net_worth_view_curve() },
							{ value: 'donut', label: m.net_worth_view_donut() }
						]}
						bind:value={netWorthView}
					>
						{#snippet icon(option: { value: string; label: string })}
							{#if option.value === 'curve'}
								<Icon name="trending-up" />
							{:else}
								<Icon name="pie" />
							{/if}
						{/snippet}
					</SegmentedControl>
				</div>
				{#if netWorthView === 'curve'}
					<div class="mt-4">
						<NetWorthChart
							series={data.series}
							denomination={totalsUnit}
							onreading={(point) => (reading = point)}
						/>
					</div>
				{:else}
					<div class="mt-4">
						<DonutChart
							segments={assetDonutSegments}
							othersColor="#d4d4d8"
							title={m.net_worth_assets_title()}
							meta={assetDonutMeta}
							centerCaption={m.net_worth_assets_center_label()}
							centerValue={formatCents(assetsTotalCents, getLocale(), totalsUnit)}
							emptyText={m.net_worth_assets_empty()}
						/>
						<div class="mt-5 border-t border-zinc-100 pt-4">
							<div class="flex items-center justify-between gap-3">
								<span class="text-sm font-semibold text-zinc-900">{m.net_worth_debt_label()}</span>
								<span class="text-sm font-semibold text-rose-600 tabular-nums">
									{formatCents(
										negativeBalanceDisplayCents(negativeBalanceTotalCents),
										getLocale(),
										totalsUnit
									)}
								</span>
							</div>
							<p class="mt-1 text-xs text-zinc-400">{m.net_worth_debt_note()}</p>
						</div>
					</div>
				{/if}
			</div>

			<SavingsGoalsSection
				goals={data.savingsGoals}
				linkableAccounts={data.linkableAccounts}
				error={form && 'error' in form ? form.error : undefined}
			/>

			<!-- One card at every width (#1295): edit and delete beside the name, where the 390 card
			     used to spend a full « ··· » row on delete alone. The confirmation dialog guards it. -->
			<div class="grid gap-3 sm:grid-cols-2">
				{#each data.accounts as account (account.id)}
					<ListCard
						menuLabel={m.common_actions_for({ name: account.name })}
						menuItems={[
							{
								label: m.common_edit(),
								onSelect: () =>
									openEditModal({
										id: account.id,
										name: account.name,
										type: account.type,
										balanceEuros: account.balanceEuros,
										currency: account.currency
									})
							},
							{
								label: m.common_delete(),
								danger: true,
								onSelect: () => (deletingAccount = { id: account.id, name: account.name })
							}
						]}
					>
						<div class="truncate text-sm font-semibold text-zinc-900">{account.name}</div>
						<span class="mt-1 inline-block">
							<Badge tone="neutral">{netWorthAccountTypeLabel(account.type)}</Badge>
						</span>
						{#if account.connected}
							<span class="mt-1 ml-1 inline-block">
								<Badge tone="neutral">{m.net_worth_badge_connected()}</Badge>
							</span>
						{/if}
						<div
							class="mt-3 text-lg font-semibold tabular-nums {toneClass(
								account.type === 'debt' ? -account.balanceCents : account.balanceCents
							)}"
						>
							{formatCents(account.balanceCents, getLocale(), account)}
						</div>
						{#if isLoan(account)}
							<p class="mt-0.5 text-sm text-zinc-500">
								{m.loan_card_end({
									month: formatMonthLabel(
										mockSchedule(account.balanceCents).at(-1)!.date.slice(0, 7),
										getLocale()
									)
								})}
							</p>
						{/if}
						{#if account.type === 'debt'}
							<div class="flex">
								<Button
									href={isLoan(account)
										? resolve('/net-worth/[accountId]', { accountId: account.id })
										: undefined}
									onclick={isLoan(account) ? undefined : () => openEditModal(account)}
									variant="ghost"
									size="sm"
									class="-ml-3 min-h-11"
								>
									<span class="flex items-center gap-1 whitespace-nowrap">
										{isLoan(account) ? m.loan_schedule() : m.loan_track()}
										<Icon name="chevron-right" class="h-4 w-4 shrink-0" />
									</span>
								</Button>
							</div>
						{/if}
						{#if account.statementAccounts.length > 1}
							<p class="mt-2 text-sm text-zinc-700">{m.statement_check()}</p>
						{/if}
						{#if account.statementAccounts.length > 0}
							<div class="flex flex-col items-start">
								{#each account.statementAccounts as { id, displayName } (id)}
									<Button
										href={`${resolve('/settings/accounts/[accountId]', { accountId: id })}?from=net-worth`}
										variant="ghost"
										size="sm"
										class="-ml-3 min-h-11 max-w-full"
										aria-label={m.statement_check_aria({ name: displayName })}
									>
										<span class="truncate">
											{account.statementAccounts.length > 1 ? displayName : m.statement_check()}
										</span>
										<Icon name="chevron-right" class="h-4 w-4 shrink-0" />
									</Button>
								{/each}
							</div>
						{/if}
					</ListCard>
				{/each}
			</div>
		{/if}
	</section>
</main>

<!-- Create account modal -->
{#if showCreateModal}
	<Modal
		open={true}
		title={m.net_worth_modal_create_title()}
		description={m.net_worth_modal_description()}
		variant="compact"
		onClose={() => (showCreateModal = false)}
	>
		<p class="mb-1 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
			{m.net_worth_modal_create_title()}
		</p>
		<p class="mb-4 text-sm text-zinc-500 lg:hidden" aria-hidden="true">
			{m.net_worth_modal_description()}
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
					if (result.type === 'success') showCreateModal = false;
				};
			}}
		>
			<label class="block text-xs font-medium text-zinc-600">
				{m.net_worth_field_name()}
				<input
					type="text"
					name="name"
					class="mt-1.5 w-full {inputBase}"
					placeholder={m.net_worth_field_name_placeholder()}
					required
				/>
			</label>
			<label class="block text-xs font-medium text-zinc-600">
				{m.net_worth_field_type()}
				<div class="mt-1.5">
					<Select
						name="type"
						bind:value={createType}
						options={typeOptions}
						ariaLabel={m.net_worth_field_type()}
					/>
				</div>
			</label>
			<div class="text-xs font-medium text-zinc-600">
				<p class="mb-1.5">{m.net_worth_field_currency()}</p>
				<CurrencyPicker
					name="currency"
					bind:value={createCurrency}
					ariaLabel={m.net_worth_field_currency()}
				/>
			</div>
			<MoneyInput
				name="balance"
				label={createType === 'debt' ? m.loan_balance_label() : m.net_worth_field_balance()}
				labelClass="text-xs font-medium text-zinc-600"
				currency={createCurrency}
				bind:value={createBalance}
				allowZero={true}
				allowNegative={true}
			/>
			{#if createType === 'debt'}
				<LoanFields
					balance={createBalance}
					denomination={totalsUnit}
					values={EMPTY}
					detected={DETECTED}
				/>
			{/if}
			<label class="block text-xs font-medium text-zinc-600">
				{m.net_worth_field_as_of_date()}
				<input type="date" name="asOfDate" max={todayIso} class="mt-1.5 w-full {inputBase}" />
				<span class="mt-1 block text-xs font-normal text-zinc-400">
					{m.net_worth_field_as_of_date_hint()}
				</span>
			</label>
			{#if isLinkableNetWorthAccountType(createType)}
				<div
					class="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-3.5 py-3"
				>
					<div class="min-w-0">
						<div class="text-xs font-medium text-zinc-900">{m.net_worth_field_connect_title()}</div>
						<div class="mt-0.5 text-xs text-zinc-500">
							{m.net_worth_field_connect_description()}
						</div>
					</div>
					<input
						type="hidden"
						name="connectToTransactions"
						value={createConnectToTransactions.toString()}
					/>
					<Switch
						checked={createConnectToTransactions}
						ariaLabel={m.net_worth_field_connect_title()}
						onchange={(next) => (createConnectToTransactions = next)}
					/>
				</div>
			{/if}
			{#if form?.error}
				<AlertBanner variant="error">{form.error}</AlertBanner>
			{/if}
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

<!-- Modale — modifier un compte -->
{#if editingAccount}
	<Modal
		open={true}
		title={m.net_worth_modal_update_title()}
		description={m.net_worth_modal_description()}
		variant="compact"
		onClose={() => (editingAccount = null)}
	>
		<p class="mb-1 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
			{m.net_worth_modal_update_title()}
		</p>
		<p class="mb-4 text-sm text-zinc-500 lg:hidden" aria-hidden="true">
			{m.net_worth_modal_description()}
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
					if (result.type === 'success') editingAccount = null;
				};
			}}
		>
			<input type="hidden" name="id" value={editingAccount.id} />
			<label class="block text-xs font-medium text-zinc-600">
				{m.net_worth_field_name()}
				<input
					type="text"
					name="name"
					class="mt-1.5 w-full {inputBase}"
					value={editingAccount.name}
					required
				/>
			</label>
			<label class="block text-xs font-medium text-zinc-600">
				{m.net_worth_field_type()}
				<div class="mt-1.5">
					<Select
						name="type"
						bind:value={editingAccount.type}
						options={typeOptions}
						ariaLabel={m.net_worth_field_type()}
					/>
				</div>
			</label>
			<MoneyInput
				name="balance"
				label={m.net_worth_field_balance()}
				labelClass="text-xs font-medium text-zinc-600"
				value={editingAccount.balanceEuros}
				currency={editingAccount.currency}
				allowZero={true}
				allowNegative={true}
			/>
			<label class="block text-xs font-medium text-zinc-600">
				{m.net_worth_field_as_of_date()}
				<input type="date" name="asOfDate" max={todayIso} class="mt-1.5 w-full {inputBase}" />
				<span class="mt-1 block text-xs font-normal text-zinc-400">
					{m.net_worth_field_as_of_date_hint()}
				</span>
			</label>
			{#if isLinkableNetWorthAccountType(editingAccount.type)}
				<div
					class="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-3.5 py-3"
				>
					<div class="min-w-0">
						<div class="text-xs font-medium text-zinc-900">{m.net_worth_field_connect_title()}</div>
						<div class="mt-0.5 text-xs text-zinc-500">
							{m.net_worth_field_connect_description()}
						</div>
					</div>
					<input
						type="hidden"
						name="connectToTransactions"
						value={editConnectToTransactions.toString()}
					/>
					<Switch
						checked={editConnectToTransactions}
						ariaLabel={m.net_worth_field_connect_title()}
						onchange={(next) => (editConnectToTransactions = next)}
					/>
				</div>
			{/if}
			{#if form?.error}
				<AlertBanner variant="error">{form.error}</AlertBanner>
			{/if}
			<div
				class="flex gap-2 border-t border-zinc-100 pt-3 lg:items-center lg:justify-end lg:border-0 lg:pt-1"
			>
				<TapLink
					class="flex-1 justify-center lg:flex-none"
					onclick={() => (editingAccount = null)}
					disabled={updateSubmitting}
				>
					{m.common_cancel()}
				</TapLink>
				<Button type="submit" class="flex-1 lg:flex-none" loading={updateSubmitting}>
					{m.net_worth_submit_update()}
				</Button>
			</div>
		</form>
	</Modal>
{/if}

<!-- ConfirmDialog — supprimer un compte -->
{#if deletingAccount}
	<form
		method="POST"
		action="?/delete"
		use:enhance={() => {
			deleteSubmitting = true;
			return async ({ result, update }) => {
				await update();
				deleteSubmitting = false;
				if (result.type === 'success') deletingAccount = null;
			};
		}}
	>
		<input type="hidden" name="id" value={deletingAccount.id} />
		<ConfirmDialog
			open={true}
			title={m.net_worth_delete_confirm_title({ name: deletingAccount.name })}
			confirmLabel={m.common_delete()}
			tone="danger"
			confirmLoading={deleteSubmitting}
			onClose={() => (deletingAccount = null)}
		>
			<OutcomeList
				rows={[
					{
						what: m.net_worth_delete_outcome_account(),
						becomes: m.net_worth_delete_outcome_account_becomes()
					},
					{
						what: m.net_worth_delete_outcome_history(),
						becomes: m.net_worth_delete_outcome_history_becomes()
					}
				]}
			/>
			{#if form?.error}
				<AlertBanner variant="error" class="mt-2">{form.error}</AlertBanner>
			{/if}
		</ConfirmDialog>
	</form>
{/if}
