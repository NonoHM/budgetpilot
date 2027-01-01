<script lang="ts">
	import { page } from '$app/state';
	import AdminHeader from '$lib/components/admin/AdminHeader.svelte';
	import { SETTING_ROWS } from '$lib/components/admin/settingRows';
	import MemberCard, { type MemberActions } from '$lib/components/admin/MemberCard.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import BannerLines from '$lib/components/ui/BannerLines.svelte';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import DialogPhoneHeader from '$lib/components/ui/DialogPhoneHeader.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import type { IconName } from '$lib/components/ui/Icon.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import ReauthFields from '$lib/components/ui/ReauthFields.svelte';
	import RowMenu, { type RowMenuItem } from '$lib/components/ui/RowMenu.svelte';
	import { formatMoment, formatShortDate } from '$lib/domain/dateFormat';
	import { personName } from '$lib/domain/personName';
	import { WORTH_SEARCHING } from '$lib/domain/paging';
	import { enhance } from '$lib/forms/enhance';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import { shownIdentity } from '$lib/shownIdentity';
	import { cardBase, headerAction, headerActions, pageShell, transitionHover } from '$lib/styles';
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
	/** The administrator's own name and email hide with the rest of their screen; the others stay told apart. */
	const identity = (member: Member) => {
		const own = isSelf(member) ? shownIdentity : (text: string) => text;
		const name = personName(member);
		return { name: name && own(name), email: own(member.email) };
	};
	/** On one line: two members can share a name. */
	const who = (member: Member) => {
		const { name, email } = identity(member);
		return name ? `${name} · ${email}` : email;
	};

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

	const columns: DataColumn<Member>[] = $derived([
		{ key: 'email', label: m.admin_table_member(), cell: memberCell },
		{ key: 'role', label: m.admin_table_role(), cell: roleCell, width: 'w-28' },
		{
			key: 'created',
			label: m.admin_table_created(),
			cell: createdCell,
			width: 'w-36'
		},
		{
			key: 'transactions',
			label: m.admin_table_transactions(),
			cell: transactionsCell,
			width: 'w-32',
			end: true
		},
		{
			key: 'actions',
			label: m.admin_table_actions(),
			cell: actionsCell,
			width: 'w-20',
			end: true,
			titleHidden: true
		}
	]);

	let opened: Member | null = $state(null);
	let deleteTarget: Member | null = $state(null);
	let resetTarget: Member | null = $state(null);
	let roleTarget: Member | null = $state(null);
	// Kept apart from the target, so that the question does not turn round while it closes.
	let revoking = $state(false);
	// One dialog at a time: the card gives way to the question it asks.
	const askRole = (member: Member) => {
		opened = null;
		roleTarget = member;
		revoking = member.role === 'ADMIN';
	};
	const askReset = (member: Member) => {
		opened = null;
		resetTarget = member;
	};
	const askDelete = (member: Member) => {
		opened = null;
		deleteTarget = member;
	};
	type AccessAction = 'suspendUser' | 'reactivateUser' | 'endSessions';
	let accessTarget = $state<Member | null>(null);
	// Kept apart from the target, as `revoking` is.
	let accessAction: AccessAction = $state('suspendUser');
	const askAccess = (action: AccessAction) => (member: Member) => {
		opened = null;
		accessTarget = member;
		accessAction = action;
	};
	type Question = {
		title: string;
		label: string;
		icon?: IconName;
		outcome: { what: string; becomes: string }[];
	};
	const accessQuestion = $derived.by((): Question => {
		if (accessAction === 'reactivateUser') {
			return {
				title: m.admin_reactivate_title(),
				label: m.admin_reactivate(),
				icon: 'reactivate',
				outcome: [
					{ what: m.admin_access_sign_in(), becomes: m.admin_access_allowed() },
					{ what: m.admin_reset_access(), becomes: m.admin_access_still_ended() }
				]
			};
		}
		const ended = { what: m.admin_reset_access(), becomes: m.admin_reset_access_ended() };
		if (accessAction === 'endSessions') {
			return {
				title: m.admin_end_sessions_title(),
				label: m.admin_end_sessions_label(),
				outcome: [
					ended,
					{ what: m.admin_reset_password_short(), becomes: m.admin_access_password_kept() }
				]
			};
		}
		const invitations = {
			what: m.admin_access_invitations(),
			becomes: m.admin_access_invitations_revoked()
		};
		return {
			title: m.admin_suspend_title(),
			label: m.admin_suspend(),
			outcome: [
				{ what: m.admin_access_sign_in(), becomes: m.admin_access_refused() },
				ended,
				{ what: m.admin_access_background(), becomes: m.admin_access_stopped() },
				...(accessTarget?.role === 'ADMIN' ? [invitations] : []),
				{ what: m.admin_access_data(), becomes: m.admin_access_data_kept() }
			]
		};
	});
	const accessDialog = new ReauthDialog(
		() => 'accessError',
		() => (accessTarget = null)
	);
	const roleDialog = new ReauthDialog(
		() => 'roleError',
		() => (roleTarget = null)
	);
	const deleteDialog = new ReauthDialog(
		() => 'deleteError',
		() => (deleteTarget = null)
	);
	const resetDialog = new ReauthDialog(
		() => 'resetError',
		() => (resetTarget = null)
	);
	/** One with no use on a suspended account, or nothing to end, is not offered. */
	const actionsOn = (member: Member): MemberActions => {
		const act = (action: AccessAction, label: string, icon: RowMenuItem['icon']): RowMenuItem => ({
			label,
			icon,
			onSelect: () => askAccess(action)(member)
		});
		const remove: RowMenuItem = {
			label: m.common_delete(),
			icon: 'delete',
			danger: true,
			onSelect: () => askDelete(member)
		};
		const demote: RowMenuItem | undefined =
			member.role === 'ADMIN'
				? {
						label: m.admin_role_revoke(),
						icon: 'administrator-off',
						onSelect: () => askRole(member)
					}
				: undefined;
		if (member.suspendedAt) {
			return {
				role: demote,
				account: [act('reactivateUser', m.admin_reactivate(), 'reactivate'), remove]
			};
		}
		return {
			role: demote ?? {
				label: m.admin_role_grant(),
				icon: 'administrator',
				onSelect: () => askRole(member)
			},
			password: {
				label: m.admin_reset_password(),
				icon: 'key',
				onSelect: () => askReset(member)
			},
			sessions:
				member.sessionCount + member.tokenCount > 0
					? act('endSessions', m.admin_end_sessions(), 'log-out')
					: undefined,
			account: [act('suspendUser', m.admin_suspend(), 'suspend'), remove]
		};
	};
	const menuOf = (member: Member): RowMenuItem[] => {
		const { role, password, sessions, account } = actionsOn(member);
		return [
			{ label: m.admin_member_open(), icon: 'user', onSelect: () => (opened = member) },
			...[role, password, sessions].filter((item) => item !== undefined),
			...account
		];
	};
	/** The mouse opens the card from anywhere on the row; the keyboard has the button on the name. */
	const openFromRow = (member: Member) => (event: MouseEvent) => {
		// Neither a button of the row, nor the end of a text being selected to be copied.
		if ((event.target as Element).closest('button') || getSelection()?.isCollapsed === false)
			return;
		opened = member;
	};

	const done = $derived(form?.deleteSuccess ?? form?.roleSuccess ?? form?.accessSuccess);

	// Shown until closed, and never again: the server keeps only its hash.
	let closedPassword = $state<string>();
	const newPassword = $derived(
		form?.temporaryPassword !== closedPassword ? form?.temporaryPassword : undefined
	);
	const closeNewPassword = () => (closedPassword = form?.temporaryPassword);
</script>

<svelte:head>
	<title>{m.admin_page_title()}</title>
</svelte:head>

{#snippet memberCell(member: Member)}
	{@const { name, email } = identity(member)}
	<span class="flex items-center gap-2 text-zinc-900">
		<!-- -my-3: the 44 px target overhangs the cell rather than make the row taller. -->
		<button
			type="button"
			aria-haspopup="dialog"
			title={who(member)}
			class="-mx-2 -my-3 h-11 min-w-0 truncate rounded-lg px-2 text-left focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none focus-visible:ring-inset"
			onclick={() => (opened = member)}
		>
			{#if name}
				<span class="block truncate leading-5 font-medium">{name}</span>
				<span class="block truncate text-xs leading-4 text-zinc-500">{email}</span>
			{:else}
				{email}
			{/if}
		</button>
		{#if isSelf(member)}<Badge tone="neutral">{m.admin_you()}</Badge>{/if}
		{@render suspendedBadge(member)}
	</span>
{/snippet}
{#snippet suspendedBadge({ suspendedAt }: Member)}
	{#if suspendedAt}<Badge tone="warning">{m.admin_suspended()}</Badge>{/if}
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
		<div class="-my-3 -mr-2">
			<RowMenu label={m.common_actions_for({ name: who(member) })} items={menuOf(member)} />
		</div>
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
			{#if done}<AlertBanner variant="success">{done}</AlertBanner>{/if}
			{#if form?.consentKept}
				<BannerLines
					lines={[m.admin_delete_consent_kept()]}
					help={m.admin_delete_consent_kept_help()}
					variant="warning"
				/>
			{/if}

			<LongList
				paging={data.paging}
				count={countLine}
				search={searchable ? m.admin_members_search() : undefined}
				filters={searchable ? [roleFilter] : []}
			>
				<ul class="space-y-3 lg:hidden">
					{#each data.members as member (member.id)}
						{@const { name, email } = identity(member)}
						<!-- One anatomy for every user card (#1295): the name or the email alone on its line, every badge
						     under it, the same ListCard insets whether or not the card has a menu. -->
						<li>
							<ListCard
								onOpen={() => (opened = member)}
								menuLabel={m.common_actions_for({ name: who(member) })}
								menuItems={isSelf(member) ? [] : menuOf(member)}
							>
								<span class="block truncate text-[15.5px] font-bold text-zinc-950">
									{name ?? email}
								</span>
								{#if name}
									<span class="block truncate text-[12.5px] text-zinc-500">{email}</span>
								{/if}
								<span class="mt-1.5 flex flex-wrap items-center gap-1.5">
									{@render roleCell(member)}
									{#if isSelf(member)}<Badge tone="neutral">{m.admin_you()}</Badge>{/if}
									{@render suspendedBadge(member)}
								</span>
								<span class="mt-1.5 block text-[12.5px] text-zinc-500">
									{m.admin_table_created()}
									{createdOn(member)} · {pluralTx(member.transactionCount)}
								</span>
							</ListCard>
						</li>
					{/each}
				</ul>
				<div class="{cardBase} hidden overflow-x-auto lg:block">
					<DataTable
						{columns}
						rows={data.members}
						row={(member) => ({
							class: `cursor-pointer hover:bg-zinc-50 ${transitionHover}`,
							onclick: openFromRow(member)
						})}
					/>
				</div>
			</LongList>
		</div>
	</div>
</main>

{#if opened}
	{@const member = opened}
	<MemberCard
		{member}
		self={isSelf(member)}
		actions={isSelf(member) ? undefined : actionsOn(member)}
		onClose={() => (opened = null)}
	/>
{/if}

<form
	bind:this={roleDialog.formEl}
	method="POST"
	action={actionHere(page.url, 'setRole')}
	oninput={roleDialog.resume}
	use:enhance={roleDialog.submit}
>
	<input type="hidden" name="targetUserId" value={roleTarget?.id ?? ''} />
	<input type="hidden" name="role" value={revoking ? 'USER' : 'ADMIN'} />
	<ConfirmDialog
		open={roleTarget !== null}
		title={revoking ? m.admin_role_revoke_title() : m.admin_role_grant_title()}
		description={revoking ? m.admin_role_revoke_description() : m.admin_role_grant_description()}
		confirmLabel={revoking ? m.admin_role_revoke_label() : m.admin_role_grant_label()}
		icon={revoking ? undefined : 'administrator'}
		phase={roleDialog.phase}
		error={roleDialog.error}
		onClose={roleDialog.close}
	>
		{#if roleTarget}
			<p class="text-sm font-medium wrap-anywhere text-zinc-900">{who(roleTarget)}</p>
			<div class="mt-4">
				<ReauthFields asksCode={data.reauthAsksCode} idPrefix="admin-role" />
			</div>
		{/if}
	</ConfirmDialog>
</form>

<form
	bind:this={accessDialog.formEl}
	method="POST"
	action={actionHere(page.url, accessAction)}
	oninput={accessDialog.resume}
	use:enhance={accessDialog.submit}
>
	<input type="hidden" name="targetUserId" value={accessTarget?.id ?? ''} />
	<ConfirmDialog
		open={accessTarget !== null}
		title={accessQuestion.title}
		confirmLabel={accessQuestion.label}
		icon={accessQuestion.icon}
		tone={accessAction === 'reactivateUser' ? 'default' : 'danger'}
		phase={accessDialog.phase}
		error={accessDialog.error}
		onClose={accessDialog.close}
	>
		{#if accessTarget}
			<p class="text-sm font-medium wrap-anywhere text-zinc-900">{who(accessTarget)}</p>
			<div class="mt-3"><OutcomeList rows={accessQuestion.outcome} /></div>
			<div class="mt-4">
				<ReauthFields asksCode={data.reauthAsksCode} idPrefix="admin-access" />
			</div>
		{/if}
	</ConfirmDialog>
</form>

<form
	bind:this={deleteDialog.formEl}
	method="POST"
	action={actionHere(page.url, 'deleteUser')}
	oninput={deleteDialog.resume}
	use:enhance={deleteDialog.submit}
>
	<input type="hidden" name="targetUserId" value={deleteTarget?.id ?? ''} />
	<ConfirmDialog
		open={deleteTarget !== null}
		title={m.admin_delete_confirm_title()}
		description={m.admin_delete_confirm_description()}
		confirmLabel={m.common_delete()}
		tone="danger"
		phase={deleteDialog.phase}
		error={deleteDialog.error}
		onClose={deleteDialog.close}
	>
		{#if deleteTarget}
			<p class="text-sm font-medium wrap-anywhere text-zinc-900">{who(deleteTarget)}</p>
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

<form
	bind:this={resetDialog.formEl}
	method="POST"
	action={actionHere(page.url, 'resetPassword')}
	oninput={resetDialog.resume}
	use:enhance={resetDialog.submit}
>
	<input type="hidden" name="targetUserId" value={resetTarget?.id ?? ''} />
	<ConfirmDialog
		open={resetTarget !== null}
		title={m.admin_reset_confirm_title()}
		confirmLabel={m.admin_reset_confirm_label()}
		tone="danger"
		phase={resetDialog.phase}
		error={resetDialog.error}
		onClose={resetDialog.close}
	>
		{#if resetTarget}
			<p class="text-sm font-medium wrap-anywhere text-zinc-900">{who(resetTarget)}</p>
			<div class="mt-3">
				<OutcomeList
					rows={[
						{
							what: m.admin_temp_password_title(),
							becomes: m.admin_reset_once({
								duration: SETTING_ROWS.BP_TEMPORARY_PASSWORD_HOURS.show(
									String(data.temporaryPasswordHours)
								)
							})
						},
						{ what: m.admin_reset_access(), becomes: m.admin_reset_access_ended() },
						...(resetTarget.twoFactor
							? [{ what: m.admin_member_two_factor(), becomes: m.admin_reset_code_asked() }]
							: [])
					]}
				/>
			</div>
			{#if !resetTarget.twoFactor}
				<p class="mt-3 text-sm text-amber-700">{m.admin_reset_opens_account()}</p>
			{/if}
			<div class="mt-4">
				<ReauthFields asksCode={data.reauthAsksCode} idPrefix="admin-reset" />
			</div>
		{/if}
	</ConfirmDialog>
</form>

<Modal
	open={newPassword !== undefined}
	title={m.admin_temp_password_title()}
	description={m.admin_temp_password_notice()}
	variant="compact"
	stayOpen
	onClose={closeNewPassword}
>
	<div class="flex flex-col gap-5">
		<DialogPhoneHeader
			title={m.admin_temp_password_title()}
			description={m.admin_temp_password_notice()}
			icon="key"
		/>
		<div class="space-y-2">
			<p class="text-sm wrap-anywhere text-zinc-600">{form?.resetTargetEmail}</p>
			<div
				class="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2"
			>
				<code class="font-mono text-base font-semibold wrap-anywhere text-zinc-900 select-all">
					{newPassword}
				</code>
				<CopyButton
					value={newPassword ?? ''}
					class="h-11 shrink-0"
					aria-label={m.admin_copy_password_aria()}
					data-autofocus
				/>
			</div>
			{#if form?.temporaryPasswordExpiresAt}
				<p class="text-sm text-zinc-600">
					{m.admin_temp_password_until({
						at: formatMoment(form.temporaryPasswordExpiresAt, locale)
					})}
				</p>
			{/if}
		</div>
		<div class="flex justify-end">
			<Button class="h-11 w-full lg:h-auto lg:w-auto" onclick={closeNewPassword}>
				{m.api_done()}
			</Button>
		</div>
	</div>
</Modal>
