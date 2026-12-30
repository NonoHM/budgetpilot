<script lang="ts">
	import { page } from '$app/state';
	import AdminHeader from '$lib/components/admin/AdminHeader.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import ReauthFields from '$lib/components/ui/ReauthFields.svelte';
	import RowActions from '$lib/components/ui/RowActions.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { WORTH_SEARCHING } from '$lib/domain/paging';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, headerAction, headerActions, pageShell } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Member = PageProps['data']['members'][number];

	const locale = getLocale();
	const number = new Intl.NumberFormat(locale);

	// The same short date every other screen writes (#1295): « 12/03/2026 » read as 12 March in English.
	const createdOn = ({ createdAt }: Member) =>
		formatShortDate(new Date(createdAt).toISOString().slice(0, 10), locale);
	const roleName = (role: Member['role']) =>
		role === 'ADMIN' ? m.admin_role_admin() : m.admin_role_user();
	const pluralTx = (count: number) =>
		count > 1
			? m.categories_delete_tx_count_many({ count: number.format(count) })
			: m.categories_delete_tx_count_one({ count });
	const isSelf = ({ id }: Member) => id === data.currentUserId;

	const total = $derived(data.paging.total);
	const countLine = $derived(
		total === 1
			? m.admin_members_count_one()
			: m.admin_members_count_other({
					count: `${number.format(total)}${data.paging.more ? '+' : ''}`
				})
	);
	const narrowed = $derived(['q', 'role'].some((name) => page.url.searchParams.get(name)));
	/** Once there, it stays: clearing the field must not take it away. */
	const field = { shown: false };
	const searchable = $derived((field.shown ||= total > WORTH_SEARCHING || narrowed));
	const roleFilter = {
		name: 'role',
		label: m.admin_table_role(),
		options: [
			{ value: '', label: m.admin_role_all() },
			{ value: 'ADMIN', label: m.admin_role_admin() },
			{ value: 'USER', label: m.admin_role_user() }
		]
	};

	// Beside the sidebar at 1024, the room goes to the email: the two others step aside until `xl`.
	const columns: DataColumn<Member>[] = $derived([
		{ key: 'email', label: m.admin_table_email(), cell: emailCell },
		{ key: 'role', label: m.admin_table_role(), cell: roleCell, width: 'w-28' },
		{
			key: 'created',
			label: m.admin_table_created(),
			cell: createdCell,
			width: 'w-36',
			shown: 'hidden xl:table-cell'
		},
		{
			key: 'transactions',
			label: m.admin_table_transactions(),
			cell: transactionsCell,
			width: 'w-32',
			shown: 'hidden xl:table-cell',
			end: true
		},
		{
			key: 'actions',
			label: m.admin_table_actions(),
			cell: actionsCell,
			width: 'w-72',
			titleHidden: true
		}
	]);

	let deleteTarget: Member | null = $state(null);
	let resetTarget: Member | null = $state(null);
</script>

<svelte:head>
	<title>{m.admin_page_title()}</title>
</svelte:head>

{#snippet emailCell(member: Member)}
	<span class="flex items-center gap-2 text-zinc-900">
		<span class="min-w-0 truncate" title={member.email}>{member.email}</span>
		{#if isSelf(member)}<Badge tone="neutral">{m.admin_you()}</Badge>{/if}
	</span>
{/snippet}
{#snippet roleCell({ role }: Member)}
	<Badge tone="neutral" solid={role === 'ADMIN'} bordered={role !== 'ADMIN'}>
		{roleName(role)}
	</Badge>
{/snippet}
{#snippet createdCell(member: Member)}
	<span class="whitespace-nowrap text-zinc-500 tabular-nums">{createdOn(member)}</span>
{/snippet}
{#snippet transactionsCell({ transactionCount }: Member)}
	<span class="text-zinc-500 tabular-nums">{number.format(transactionCount)}</span>
{/snippet}
{#snippet actionsCell(member: Member)}
	{#if !isSelf(member)}
		<RowActions
			name={member.email}
			actions={[
				{
					label: m.admin_reset_password(),
					icon: 'key',
					text: m.admin_reset_password_short(),
					onSelect: () => (resetTarget = member)
				},
				{
					label: m.common_delete(),
					icon: 'delete',
					text: m.common_delete(),
					onSelect: () => (deleteTarget = member)
				}
			]}
		/>
	{/if}
{/snippet}

<main class={pageShell}>
	<div class="mx-auto max-w-5xl">
		<AdminHeader on="members">
			{#snippet actions()}
				<div data-header-actions class={headerActions}>
					<Button href="/register" class={headerAction}>
						{m.admin_create_user()}
					</Button>
				</div>
			{/snippet}
		</AdminHeader>
		<div class="space-y-4">
			{#if form?.temporaryPassword}
				<div class="rounded-xl border border-amber-200 bg-amber-50 p-4">
					<p class="flex items-start gap-1.5 text-sm font-medium text-amber-900">
						<Icon name="warning" class="mt-0.5 h-4 w-4 shrink-0" />
						<span class="min-w-0 break-words">
							{m.admin_temp_password_for({ email: form.resetTargetEmail ?? '' })}
						</span>
					</p>
					<div
						class="mt-3 flex max-w-md items-center justify-between gap-3 rounded-xl bg-white px-4 py-3"
					>
						<span class="truncate font-mono text-base font-semibold text-zinc-900">
							{form.temporaryPassword}
						</span>
						<CopyButton
							value={form.temporaryPassword}
							iconOnly
							label={m.admin_copy_password_aria()}
						/>
					</div>
					<p class="mt-2 text-xs text-amber-700">{m.admin_temp_password_notice()}</p>
				</div>
			{/if}
			{#if form?.deleteSuccess}
				<AlertBanner variant="success">{form.deleteSuccess}</AlertBanner>
			{/if}
			{#if form?.deleteError}
				<AlertBanner variant="error">{form.deleteError}</AlertBanner>
			{/if}
			{#if form?.resetError}
				<AlertBanner variant="error">{form.resetError}</AlertBanner>
			{/if}

			<LongList
				paging={data.paging}
				count={countLine}
				search={searchable ? m.admin_members_search() : undefined}
				filters={searchable ? [roleFilter] : []}
			>
				<ul class="space-y-3 lg:hidden">
					{#each data.members as member (member.id)}
						<!-- One anatomy for every user card (#1295): the email alone on its line, every badge
						     under it, the same ListCard insets whether or not the card has a menu. -->
						<li>
							<ListCard
								menuLabel={isSelf(member)
									? undefined
									: m.common_actions_for({ name: member.email })}
								menuItems={isSelf(member)
									? []
									: [
											{
												label: m.admin_reset_password(),
												onSelect: () => (resetTarget = member)
											},
											{
												label: m.common_delete(),
												danger: true,
												onSelect: () => (deleteTarget = member)
											}
										]}
							>
								<span class="block truncate text-[15.5px] font-bold text-zinc-950">
									{member.email}
								</span>
								<div class="mt-1.5 flex flex-wrap items-center gap-1.5">
									{@render roleCell(member)}
									{#if isSelf(member)}<Badge tone="neutral">{m.admin_you()}</Badge>{/if}
								</div>
								<p class="mt-1.5 text-[12.5px] text-zinc-500">
									{m.admin_table_created()}
									{createdOn(member)} · {pluralTx(member.transactionCount)}
								</p>
							</ListCard>
						</li>
					{/each}
				</ul>
				<div class="{cardBase} hidden overflow-x-auto lg:block">
					<DataTable {columns} rows={data.members} />
				</div>
			</LongList>
		</div>
	</div>
</main>

<!-- Confirm suppression -->
<form method="POST" action={actionHere(page.url, 'deleteUser')}>
	<input type="hidden" name="targetUserId" value={deleteTarget?.id ?? ''} />
	<ConfirmDialog
		open={deleteTarget !== null}
		title={m.admin_delete_confirm_title()}
		description={m.admin_delete_confirm_description()}
		confirmLabel={m.common_delete()}
		tone="danger"
		onClose={() => (deleteTarget = null)}
	>
		{#if deleteTarget}
			<p class="text-sm font-medium text-zinc-900">{deleteTarget.email}</p>
			<div class="mt-3">
				<OutcomeList
					rows={[
						{ what: m.nav_transactions(), becomes: number.format(deleteTarget.transactionCount) },
						{ what: m.nav_categories(), becomes: number.format(deleteTarget.categoryCount) },
						{ what: m.nav_budgets(), becomes: number.format(deleteTarget.budgetCount) }
					]}
				/>
			</div>
			<!-- #229: the admin's own secrets, never the target's. -->
			<div class="mt-4">
				<ReauthFields asksCode={data.reauthAsksCode} idPrefix="admin-delete" />
			</div>
		{/if}
	</ConfirmDialog>
</form>

<!-- Confirm password reset -->
<form method="POST" action={actionHere(page.url, 'resetPassword')}>
	<input type="hidden" name="targetUserId" value={resetTarget?.id ?? ''} />
	<ConfirmDialog
		open={resetTarget !== null}
		title={m.admin_reset_confirm_title()}
		description={m.admin_reset_confirm_description()}
		confirmLabel={m.admin_reset_confirm_label()}
		tone="danger"
		onClose={() => (resetTarget = null)}
	>
		{#if resetTarget}
			<p class="text-sm text-zinc-600">
				{m.admin_reset_confirm_body({ email: resetTarget.email })}
			</p>
			<div class="mt-4">
				<ReauthFields asksCode={data.reauthAsksCode} idPrefix="admin-reset" />
			</div>
		{/if}
	</ConfirmDialog>
</form>
