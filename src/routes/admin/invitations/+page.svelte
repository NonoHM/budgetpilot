<script lang="ts">
	import { page } from '$app/state';
	import AdminHeader from '$lib/components/admin/AdminHeader.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import { WORTH_SEARCHING } from '$lib/domain/paging';
	import { enhance } from '$lib/forms/enhance';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import { cardBase, inputBase, pageShell } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Invitation = PageProps['data']['invitations'][number];

	const locale = getLocale();
	const number = new Intl.NumberFormat(locale);
	const dateTimeFormatter = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short'
	});
	const formatDateTime = (value: Date | string) => dateTimeFormatter.format(new Date(value));
	const nameOf = ({ email }: Invitation) => email ?? m.admin_invitation_generic_link();

	const total = $derived(data.paging.total);
	const countLine = $derived(
		total === 1
			? m.admin_invitations_count_one()
			: m.admin_invitations_count_other({
					count: `${number.format(total)}${data.paging.more ? '+' : ''}`
				})
	);
	const narrowed = $derived(['q', 'state'].some((name) => page.url.searchParams.get(name)));
	/** Once there, it stays: clearing the field must not take it away. */
	const field = { shown: false };
	const searchable = $derived((field.shown ||= total > WORTH_SEARCHING || narrowed));
	const stateFilter = {
		name: 'state',
		label: m.admin_invitation_state(),
		options: [
			{ value: '', label: m.admin_invitation_state_all() },
			{ value: 'valid', label: m.admin_invitation_state_valid() },
			{ value: 'expired', label: m.admin_invitation_state_expired() }
		]
	};

	const columns: DataColumn<Invitation>[] = $derived([
		{ key: 'email', label: m.admin_table_email(), cell: emailCell },
		{ key: 'expires', label: m.admin_invitation_expires(), cell: expiresCell, width: 'w-80' },
		{
			key: 'actions',
			label: m.admin_table_actions(),
			cell: actionsCell,
			width: 'w-36',
			end: true,
			titleHidden: true
		}
	]);

	let creating = $state(false);
	let revokeTarget: Invitation | null = $state(null);
	const revokeDialog = new ReauthDialog(
		() => 'revokeInviteError',
		() => (revokeTarget = null)
	);
</script>

<svelte:head>
	<title>{m.admin_page_title()}</title>
</svelte:head>

{#snippet emailCell(invitation: Invitation)}
	<span class="block truncate text-zinc-900" title={invitation.email}>{nameOf(invitation)}</span>
{/snippet}
{#snippet expiresCell({ expiresAt, expired }: Invitation)}
	<span class="flex items-center gap-2 text-zinc-500 tabular-nums">
		<span class="whitespace-nowrap">{formatDateTime(expiresAt)}</span>
		{#if expired}<Badge tone="neutral">{m.admin_invitation_state_expired()}</Badge>{/if}
	</span>
{/snippet}
{#snippet actionsCell(invitation: Invitation)}
	<!-- -my-3: the 44 px target overhangs the cell rather than make the row taller than its text. -->
	<button
		type="button"
		class="-my-3 inline-flex min-h-11 items-center rounded-lg text-sm font-medium text-rose-600 hover:text-rose-700 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 focus-visible:outline-none"
		aria-label={m.common_action_named({
			action: m.admin_invitation_revoke(),
			name: nameOf(invitation)
		})}
		onclick={() => (revokeTarget = invitation)}
	>
		{m.admin_invitation_revoke()}
	</button>
{/snippet}

<main class={pageShell}>
	<div class="mx-auto max-w-5xl">
		<AdminHeader on="invitations" />
		<div class="space-y-4">
			<div class="{cardBase} space-y-4 p-5">
				<form
					method="POST"
					action="?/createInvitation"
					use:enhance={() => {
						creating = true;
						return async ({ update }) => {
							await update();
							creating = false;
						};
					}}
					class="flex flex-col gap-2 lg:flex-row lg:items-end lg:gap-3"
				>
					<div class="w-full space-y-1 lg:max-w-md">
						<div class="flex items-center gap-1">
							<label class="text-sm font-medium" for="invitation-email">
								{m.admin_invitation_email_label()}
							</label>
							<InfoTip text={m.admin_invitations_subtitle()} />
						</div>
						<input
							class="{inputBase} w-full"
							id="invitation-email"
							name="email"
							type="email"
							autocomplete="off"
							placeholder={m.admin_invitation_email_placeholder()}
						/>
					</div>
					<Button type="submit" size="field" loading={creating} class="max-lg:h-11 max-lg:w-full">
						{m.admin_invitation_create()}
					</Button>
				</form>

				{#if form?.inviteError}
					<AlertBanner variant="error">{form.inviteError}</AlertBanner>
				{/if}
				{#if form?.inviteUrl}
					<div class="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
						<p class="flex items-start gap-1.5 font-medium">
							<Icon name="warning" class="mt-0.5 h-4 w-4 shrink-0" />
							{m.admin_invitation_created_notice()}
						</p>
						<div class="mt-2 flex items-center gap-2">
							<input
								class="h-11 w-full min-w-0 truncate rounded-lg border border-amber-200 bg-white px-3 font-mono text-xs text-zinc-900"
								type="text"
								readonly
								aria-label={m.admin_invitation_link_aria()}
								value={form.inviteUrl}
								onclick={(event) => event.currentTarget.select()}
							/>
							<CopyButton value={form.inviteUrl} class="h-11 shrink-0" />
						</div>
						<p class="mt-2 text-xs text-amber-700">
							{m.admin_invitation_created_expiry({
								expiresAt: formatDateTime(form.inviteExpiresAt ?? new Date())
							})}
						</p>
					</div>
				{/if}
			</div>

			{#if form?.revokeInviteSuccess}
				<AlertBanner variant="success">{form.revokeInviteSuccess}</AlertBanner>
			{/if}

			{#if total === 0 && !narrowed}
				<EmptyState title={m.admin_invitations_empty()}>
					{#snippet icon()}<Icon name="inbox" class="h-5 w-5 text-zinc-500" />{/snippet}
				</EmptyState>
			{:else}
				<LongList
					paging={data.paging}
					count={countLine}
					search={searchable ? m.admin_members_search() : undefined}
					filters={searchable ? [stateFilter] : []}
				>
					<ul class="space-y-2 lg:hidden">
						{#each data.invitations as invitation (invitation.id)}
							<!-- Revoke is always visible: one action alone on its card gains nothing behind a menu. -->
							<li>
								<ListCard>
									<div class="flex items-center justify-between gap-3">
										<div class="min-w-0">
											<p class="truncate text-sm font-medium text-zinc-900">{nameOf(invitation)}</p>
											<p
												class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500"
											>
												{#if invitation.expired}
													<Badge tone="neutral">{m.admin_invitation_state_expired()}</Badge>
													{formatDateTime(invitation.expiresAt)}
												{:else}
													{m.admin_invitation_expires()}
													{formatDateTime(invitation.expiresAt)}
												{/if}
											</p>
										</div>
										{@render actionsCell(invitation)}
									</div>
								</ListCard>
							</li>
						{/each}
					</ul>
					<div class="{cardBase} hidden overflow-x-auto lg:block">
						<DataTable {columns} rows={data.invitations} />
					</div>
				</LongList>
			{/if}
		</div>
	</div>
</main>

<form
	method="POST"
	action={actionHere(page.url, 'revokeInvitation')}
	use:enhance={revokeDialog.submit}
>
	<input type="hidden" name="invitationId" value={revokeTarget?.id ?? ''} />
	<ConfirmDialog
		open={revokeTarget !== null}
		title={m.admin_invitation_revoke_confirm_title()}
		description={m.admin_invitation_revoke_confirm_description()}
		confirmLabel={m.admin_invitation_revoke()}
		tone="danger"
		phase={revokeDialog.phase}
		error={revokeDialog.error}
		onClose={revokeDialog.close}
	>
		{#if revokeTarget}
			<p class="text-sm text-zinc-600">
				{m.admin_invitation_revoke_confirm_body({
					email: revokeTarget.email ?? m.admin_invitation_generic_link()
				})}
			</p>
		{/if}
	</ConfirmDialog>
</form>
