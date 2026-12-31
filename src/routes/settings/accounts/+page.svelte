<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import RowMenu from '$lib/components/ui/RowMenu.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { shownCount } from '$lib/domain/paging';
	import { enhance } from '$lib/forms/enhance';
	import { formatCents } from '$lib/money/display';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import { cardBase, inputBase, pageShell, pageTitle, transitionHover } from '$lib/styles';
	import type { PageProps } from './$types';

	/** The accounts a statement can come from (#1909). A row leads to the account's own page. */
	let { data, form }: PageProps = $props();

	type Account = PageProps['data']['accounts'][number];

	const locale = getLocale();
	const total = $derived(data.paging.total);
	const narrowed = $derived(Boolean(page.url.searchParams.get('q')));
	const countLine = $derived(
		total === 1
			? m.accounts_count_one({ count: 1 })
			: m.accounts_count_many({ count: shownCount(data.paging, locale) })
	);
	const addressOf = ({ id }: Account) =>
		resolve('/settings/accounts/[accountId]', { accountId: id });
	/** What tells the account from another of its name: the end of its number, and what it holds. */
	const detailOf = ({ discriminant: fragment, transactionCount: count }: Account) => {
		if (fragment === null)
			return count === 1 ? m.accounts_tx_count_one({ count }) : m.accounts_tx_count_many({ count });
		return count === 1
			? m.import_account_option_detail_one({ fragment, count })
			: m.import_account_option_detail_many({ fragment, count });
	};
	const differenceOf = (account: Account) => {
		const cents = account.lastStatement?.differenceCents;
		if (cents === undefined || cents === 0) return null;
		return cents === null
			? m.statement_row_unknown()
			: m.statement_row_off({ amount: formatCents(cents, locale, account) });
	};

	const netWorthOptions = $derived([
		{ value: '', label: m.accounts_net_worth_none() },
		...data.linkableNetWorthAccounts.map(({ id, name }) => ({ value: id, label: name }))
	]);

	let renaming = $state<Account | null>(null);
	let archiving = $state<Account | null>(null);
	let linking = $state<Account | null>(null);
	const dialogOf = (close: () => void) => new ReauthDialog(() => 'accountsError', close);
	const renameDialog = dialogOf(() => (renaming = null));
	const archiveDialog = dialogOf(() => (archiving = null));
	const linkDialog = dialogOf(() => (linking = null));

	/** Taking an account back destroys nothing, so it is sent at once. */
	let reactivated = $state('');
	let reactivateForm = $state<HTMLFormElement | null>(null);
	async function reactivate({ id }: Account) {
		reactivated = id;
		await tick();
		reactivateForm?.requestSubmit();
	}

	const menuOf = (account: Account) => [
		{ label: m.statement_check(), onSelect: () => void goto(addressOf(account)) },
		{ label: m.accounts_rename(), onSelect: () => (renaming = account) },
		// With nothing to link to and nothing linked, the choice would be « None » alone.
		...(netWorthOptions.length > 1 || account.netWorthAccountId
			? [{ label: m.accounts_net_worth_label(), onSelect: () => (linking = account) }]
			: []),
		account.archived
			? { label: m.accounts_unarchive(), onSelect: () => void reactivate(account) }
			: { label: m.accounts_archive(), onSelect: () => (archiving = account) }
	];

	const columns: DataColumn<Account>[] = [
		{ key: 'account', label: m.import_account_row_label(), cell: accountCell },
		{
			key: 'statement',
			label: m.statement_last_heading(),
			cell: statementCell,
			width: 'w-48'
		},
		{ key: 'net-worth', label: m.nav_net_worth(), cell: netWorthCell, width: 'w-44' },
		{
			key: 'actions',
			label: m.admin_table_actions(),
			cell: actionsCell,
			width: 'w-20',
			end: true,
			titleHidden: true
		}
	];
	/** The mouse opens the row from anywhere on it; the keyboard has the link on the name. */
	const openFromRow = (account: Account) => (event: MouseEvent) => {
		if ((event.target as Element).closest('a, button') || getSelection()?.isCollapsed === false)
			return;
		void goto(addressOf(account));
	};
</script>

<svelte:head>
	<title>{m.accounts_settings_heading()} · BudgetPilot</title>
</svelte:head>

{#snippet accountCell(account: Account)}
	<span class="flex items-center gap-2">
		<!-- -my-3: the 44 px target overhangs the cell rather than make the row taller. -->
		<a
			href={addressOf(account)}
			title={account.displayName}
			class="-mx-2 -my-3 flex h-11 min-w-0 flex-col justify-center rounded-lg px-2 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset"
		>
			<span class="block truncate leading-5 font-medium text-zinc-900">{account.displayName}</span>
			<span class="block truncate text-xs leading-4 text-zinc-500">{detailOf(account)}</span>
		</a>
		{#if account.archived}<Badge tone="neutral">{m.accounts_archived()}</Badge>{/if}
	</span>
{/snippet}
{#snippet statementCell(account: Account)}
	{@const difference = differenceOf(account)}
	{#if account.lastStatement}
		<span class="block leading-5 whitespace-nowrap text-zinc-500 tabular-nums">
			{formatShortDate(account.lastStatement.date, locale)}
		</span>
		{#if difference}
			<span class="block truncate text-xs leading-4 font-medium text-amber-800" title={difference}>
				{difference}
			</span>
		{/if}
	{:else}
		<span class="text-zinc-400" aria-hidden="true">–</span>
	{/if}
{/snippet}
{#snippet netWorthCell({ netWorthAccountName: name }: Account)}
	{#if name}
		<span class="block truncate text-zinc-500" title={name}>{name}</span>
	{:else}
		<span class="text-zinc-400" aria-hidden="true">–</span>
	{/if}
{/snippet}
{#snippet actionsCell(account: Account)}
	<div class="-my-3 -mr-2">
		<RowMenu label={m.common_actions_for({ name: account.displayName })} items={menuOf(account)} />
	</div>
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-5xl space-y-4">
		<PageTrail of="/settings/accounts" />
		<div>
			<div class="flex items-center">
				<h1 class={pageTitle}>{m.accounts_settings_heading()}</h1>
				<InfoTip text={m.accounts_settings_info()} />
			</div>
			<!-- Only while an account carries the name an import gave it: renaming it ends the line. -->
			{#if data.invitation}
				<p class="text-sm text-zinc-500">{m.accounts_invitation()}</p>
			{/if}
		</div>
		{#if form && 'accountsSuccess' in form}
			{#key form}
				<AlertBanner variant="success">{form.accountsSuccess}</AlertBanner>
			{/key}
		{:else if form && 'accountsError' in form}
			<!-- Only « Reactivate » gets here: a dialog says its own refusal. -->
			{#key form}
				<AlertBanner variant="error">{form.accountsError}</AlertBanner>
			{/key}
		{/if}

		{#if total === 0 && !narrowed}
			<EmptyState
				title={m.accounts_settings_empty_title()}
				description={m.accounts_settings_empty()}
				ctaLabel={m.import_heading()}
				ctaHref={resolve('/import')}
			/>
		{:else}
			<LongList
				paging={data.paging}
				count={countLine}
				search={m.settings_remembered_accounts_search()}
			>
				<ul class="space-y-2 lg:hidden">
					{#each data.accounts as account (account.id)}
						{@const difference = differenceOf(account)}
						<li>
							<ListCard
								href={addressOf(account)}
								menuLabel={m.common_actions_for({ name: account.displayName })}
								menuItems={menuOf(account)}
							>
								<span class="block truncate text-[15.5px] font-bold text-zinc-950">
									{account.displayName}
								</span>
								<span class="block text-[12.5px] text-zinc-500">{detailOf(account)}</span>
								{#if account.archived}
									<span class="mt-1.5 flex">
										<Badge tone="neutral">{m.accounts_archived()}</Badge>
									</span>
								{/if}
								{#if account.lastStatement}
									<span class="mt-1.5 block text-[12.5px] text-zinc-500">
										{m.statement_last_on({
											date: formatShortDate(account.lastStatement.date, locale)
										})}
										{#if difference}
											<span class="font-medium text-amber-800">· {difference}</span>
										{/if}
									</span>
								{/if}
								{#if account.netWorthAccountName}
									<span class="block truncate text-[12.5px] text-zinc-500">
										{m.nav_net_worth()} · {account.netWorthAccountName}
									</span>
								{/if}
							</ListCard>
						</li>
					{/each}
				</ul>
				<div class="{cardBase} hidden overflow-x-auto lg:block">
					<DataTable
						{columns}
						rows={data.accounts}
						row={(account) => ({
							class: `cursor-pointer hover:bg-zinc-50 ${transitionHover}`,
							onclick: openFromRow(account)
						})}
					/>
				</div>
			</LongList>
		{/if}
	</section>
</main>

<form
	bind:this={renameDialog.formEl}
	method="POST"
	action={actionHere(page.url, 'renameAccount')}
	oninput={renameDialog.resume}
	use:enhance={renameDialog.submit}
>
	<input type="hidden" name="id" value={renaming?.id ?? ''} />
	<ConfirmDialog
		open={renaming !== null}
		title={m.accounts_rename_modal_title()}
		description={m.accounts_rename_modal_description()}
		icon="edit"
		confirmLabel={m.common_save()}
		phase={renameDialog.phase}
		error={renameDialog.error}
		startInField
		onClose={renameDialog.close}
	>
		{#if renaming}
			<label class="grid gap-1 text-left text-sm font-medium text-zinc-700">
				{m.import_account_create_field()}
				<!--
				`maxlength` from the server's own constant, so the field and the refusal cannot disagree.
				The generic bucket opens with an EMPTY field: its stored name is a key the member has never
				been shown, and offering it would invite them to keep it.
				-->
				<input
					type="text"
					name="newName"
					maxlength={data.nameMaxLength}
					required
					autocomplete="off"
					value={renaming.generic ? '' : renaming.displayName}
					placeholder={m.import_account_create_hint_examples()}
					class={inputBase}
				/>
			</label>
		{/if}
	</ConfirmDialog>
</form>

<form
	bind:this={linkDialog.formEl}
	method="POST"
	action={actionHere(page.url, 'linkAccountNetWorth')}
	use:enhance={linkDialog.submit}
>
	<input type="hidden" name="id" value={linking?.id ?? ''} />
	<ConfirmDialog
		open={linking !== null}
		title={m.accounts_net_worth_label()}
		description={linking?.displayName}
		icon="net-worth"
		confirmLabel={m.common_save()}
		phase={linkDialog.phase}
		error={linkDialog.error}
		onClose={linkDialog.close}
	>
		{#if linking}
			<Select
				name="netWorthAccountId"
				value={linking.netWorthAccountId ?? ''}
				options={netWorthOptions}
				ariaLabel={m.accounts_net_worth_aria({ name: linking.displayName })}
				onValueChange={linkDialog.resume}
			/>
		{/if}
	</ConfirmDialog>
</form>

<!-- NOT `tone="danger"`: archiving destroys nothing and is undone from the same row. -->
<form
	bind:this={archiveDialog.formEl}
	method="POST"
	action={actionHere(page.url, 'archiveAccount')}
	use:enhance={archiveDialog.submit}
>
	<input type="hidden" name="id" value={archiving?.id ?? ''} />
	<ConfirmDialog
		open={archiving !== null}
		title={m.accounts_archive_confirm_title({ name: archiving?.displayName ?? '' })}
		confirmLabel={m.accounts_archive()}
		phase={archiveDialog.phase}
		error={archiveDialog.error}
		onClose={archiveDialog.close}
	>
		<p class="text-sm text-zinc-600">{m.accounts_archive_confirm_body()}</p>
	</ConfirmDialog>
</form>

<form
	bind:this={reactivateForm}
	method="POST"
	action={actionHere(page.url, 'archiveAccount')}
	use:enhance
	hidden
>
	<input type="hidden" name="id" value={reactivated} />
	<input type="hidden" name="archived" value="false" />
</form>
