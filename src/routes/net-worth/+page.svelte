<script lang="ts">
	import { resolve } from '$app/paths';
	import LeftOutNotice from '$lib/components/ui/LeftOutNotice.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { fitFontSize } from '$lib/domain/textFit';
	import { formatCents } from '$lib/money/display';
	import {
		computeNetWorthTotal,
		computeNegativeBalanceTotal,
		negativeBalanceDisplayCents,
		buildNetWorthAssetBreakdown
	} from '$lib/domain/netWorth';
	import { netWorthAccountTypeLabel } from '$lib/domain/netWorthLabels';
	import { NET_WORTH_TYPE_COLORS } from '$lib/domain/colors';
	import AccountDialog from '$lib/components/net-worth/AccountDialog.svelte';
	import { formatMonthLabel } from '$lib/domain/dateFormat';
	import { loanOutlook } from '$lib/domain/loanTracking';
	import { planStanding } from '$lib/domain/payoffPlan';
	import { planStatus } from '$lib/components/net-worth/planStatus';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import GainText from '$lib/components/net-worth/GainText.svelte';
	import NetWorthChart from '$lib/components/ui/NetWorthChart.svelte';
	import DonutChart from '$lib/components/ui/DonutChart.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import SavingsGoalsSection from '$lib/components/SavingsGoalsSection.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { headerAction, headerActions, pageShell, pageTitle } from '$lib/styles';
	import Badge from '$lib/components/ui/Badge.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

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
			pct: entry.pct,
			amount: formatCents(entry.totalCents, getLocale(), totalsUnit)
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

	/** The dialog open on an account, or on a new one (`account: null`). */
	let dialog = $state<{ account: PageData['accounts'][number] | null; openLoan: boolean } | null>(
		null
	);
	let deletingAccount = $state<{ id: string; name: string } | null>(null);
	let deleteSubmitting = $state(false);

	const openCreateModal = () => (dialog = { account: null, openLoan: false });
	const openEditModal = (account: PageData['accounts'][number], openLoan = false) =>
		(dialog = { account, openLoan });

	/** One hint in a form, which goes without when the server cannot be asked. */
	async function findLoanPayment() {
		try {
			const response = await fetch(resolve('/net-worth/loan-payment'));
			return response.ok ? await response.json() : null;
		} catch {
			return null;
		}
	}

	/** The last month of a loan whose terms are kept, or null: repaid, or never at this payment. */
	function loanEnd({ debt }: PageData['accounts'][number]): string | null {
		if (!debt?.terms) return null;
		const outlook = loanOutlook({ ...debt, day: debt.since }, debt.terms, data.today);
		return outlook && outlook.coming.length > 0 ? outlook.end.slice(0, 7) : null;
	}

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
		{#if form?.error && !dialog && !deletingAccount}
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
								onSelect: () => openEditModal(account)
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
						{#if account.gain}
							{@const { counted, of } = account.gain}
							<p class="mt-0.5 text-sm"><GainText gain={account.gain} denomination={account} /></p>
							{#if counted < of}
								<p class="mt-0.5 text-xs text-zinc-500">
									{m.positions_gain_partial({ counted, of })}
								</p>
							{/if}
						{/if}
						{#if account.type === 'debt' || account.plan || (account.type === 'checking' && account.balanceCents < 0)}
							{@const standing = account.plan && planStanding(account.plan, data.today)}
							{@const end = standing ? standing.end : loanEnd(account)}
							{@const followed = Boolean(account.debt?.terms ?? account.plan)}
							{#if standing && (standing.stale || standing.status !== 'onTrack')}
								{@const status = planStatus(standing)}
								<span class="mt-2 block">
									<Badge tone={status.tone}>{status.label}</Badge>
								</span>
							{/if}
							{#if end && !standing?.stale}
								<p class="mt-1 text-sm text-zinc-500">
									{m.loan_card_end({ month: formatMonthLabel(end, getLocale()) })}
								</p>
							{/if}
							<div class="flex">
								<Button
									href={followed
										? resolve('/net-worth/[accountId]', { accountId: account.id })
										: undefined}
									onclick={followed ? undefined : () => openEditModal(account, true)}
									variant="ghost"
									size="sm"
									class="-ml-3 min-h-11"
								>
									<span class="flex items-center gap-1 whitespace-nowrap">
										{account.plan ? m.plan_open() : followed ? m.loan_schedule() : m.loan_track()}
										<Icon name="chevron-right" class="h-4 w-4 shrink-0" />
									</span>
								</Button>
							</div>
						{/if}
						{#if account.type === 'investment' && (account.hasPositions || !account.synced)}
							<div class="flex">
								<Button
									href={resolve('/net-worth/[accountId]', { accountId: account.id })}
									variant="ghost"
									size="sm"
									class="-ml-3 min-h-11"
								>
									<span class="flex items-center gap-1 whitespace-nowrap">
										{account.hasPositions ? m.positions_open() : m.positions_track()}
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
										href={resolve('/settings/accounts/[accountId]', { accountId: id })}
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

{#if dialog}
	<AccountDialog
		account={dialog.account}
		connected={dialog.account !== null && data.manualAccountNetWorthAccountId === dialog.account.id}
		openLoan={dialog.openLoan}
		base={data.totalsCurrency}
		today={data.today}
		{findLoanPayment}
		error={form?.error}
		onClose={() => (dialog = null)}
	/>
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
