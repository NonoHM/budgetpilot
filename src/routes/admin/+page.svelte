<script lang="ts">
	import { resolve } from '$app/paths';
	import InstanceSettings from '$lib/components/admin/InstanceSettings.svelte';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import {
		cardBase,
		headerAction,
		headerActions,
		inputBase,
		tableHead,
		pageShell,
		pageTitle
	} from '$lib/styles';
	import Badge from '$lib/components/ui/Badge.svelte';
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import RowActions from '$lib/components/ui/RowActions.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import ReauthFields from '$lib/components/ui/ReauthFields.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// The same short date every other screen writes (#1295): « 12/03/2026 » read as 12 March in English.
	function formatDate(value: Date | string): string {
		return formatShortDate(new Date(value).toISOString().slice(0, 10), getLocale());
	}

	function roleName(role: string): string {
		return role === 'ADMIN' ? m.admin_role_admin() : m.admin_role_user();
	}

	const dateTimeFormatter = new Intl.DateTimeFormat(getLocale(), {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
	function formatDateTime(value: Date | string): string {
		return dateTimeFormatter.format(new Date(value));
	}

	function pluralTx(n: number): string {
		return n > 1
			? m.categories_delete_tx_count_many({ count: n })
			: m.categories_delete_tx_count_one({ count: n });
	}

	let deleteTarget: (typeof data.users)[number] | null = $state(null);
	let resetTarget: (typeof data.users)[number] | null = $state(null);
	let revokeInviteTarget: (typeof data.invitations)[number] | null = $state(null);
	let resumeOpen = $state(false);

	const views = $derived([
		{ query: '', label: m.admin_view_members(), on: !data.panel },
		{ query: '?view=settings', label: m.admin_view_settings(), on: Boolean(data.panel) }
	]);

	function buildPageHref(page: number): string {
		// Local scratch value, built and discarded within this function; never stored as reactive state.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const params = new URLSearchParams();
		params.set('page', String(page));
		return `?${params.toString()}`;
	}
</script>

<!-- #986: the instance-wide AI kill switch. -->
{#snippet aiSection()}
	<div class="space-y-4 {cardBase} p-5">
		<div class="flex items-center gap-2">
			<h2 class="text-lg font-bold">{m.admin_ai_heading()}</h2>
			<span role="status">
				<!-- Three states: halted wins; otherwise « Enabled » only when AI is configured, or the
				     badge would contradict the sentence below it (found on the walk). -->
				{#if data.inferenceHalt}
					<Badge tone="warning">{m.admin_ai_state_halted()}</Badge>
				{:else if data.aiConfigured}
					<Badge tone="success">{m.admin_ai_state_running()}</Badge>
				{:else}
					<Badge tone="neutral">{m.admin_ai_state_off()}</Badge>
				{/if}
			</span>
		</div>

		{#if form?.haltError}
			<AlertBanner variant="error">{form.haltError}</AlertBanner>
		{/if}
		{#if form?.haltSuccess}
			<AlertBanner variant="success">{form.haltSuccess}</AlertBanner>
		{/if}

		{#if data.inferenceHalt}
			<p class="text-sm text-zinc-500">
				{data.inferenceHalt.haltedByEmail
					? m.admin_ai_halted_by({
							email: data.inferenceHalt.haltedByEmail,
							date: formatDateTime(data.inferenceHalt.haltedAt)
						})
					: m.admin_ai_halted_by_deleted({ date: formatDateTime(data.inferenceHalt.haltedAt) })}
			</p>
			<Button
				type="button"
				variant="secondary"
				class="h-11 w-full !rounded-xl lg:h-auto lg:w-auto lg:!rounded-lg"
				onclick={() => (resumeOpen = true)}
			>
				{m.admin_ai_resume()}
			</Button>
		{:else}
			<p class="text-sm text-zinc-500">
				{data.aiConfigured ? m.admin_ai_running_body() : m.admin_ai_not_configured()}
			</p>
			<form method="POST" action="?view=settings&/haltInference">
				<!-- Red only when there is something to stop; while AI is off the halt is a precaution (#1295). -->
				<Button
					type="submit"
					variant={data.aiConfigured ? 'danger' : 'secondary'}
					class="h-11 w-full !rounded-xl lg:h-auto lg:w-auto lg:!rounded-lg"
				>
					{m.admin_ai_halt()}
				</Button>
			</form>
		{/if}
	</div>
{/snippet}

<svelte:head>
	<title>{m.admin_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<div class="mx-auto mb-4 max-w-5xl space-y-4">
		<div class="flex flex-col gap-4 lg:min-h-9 lg:flex-row lg:items-start lg:justify-between">
			<h1 class={pageTitle}>{m.admin_heading()}</h1>
			{#if !data.panel}
				<div data-header-actions class={headerActions}>
					<Button href="/register" class={headerAction}>
						{m.admin_create_user()}
					</Button>
				</div>
			{/if}
		</div>
		<nav aria-label={m.admin_heading()}>
			<ul class="flex gap-5 border-b border-zinc-200">
				{#each views as option (option.query)}
					<li>
						<a
							href="{resolve('/admin')}{option.query}"
							aria-current={option.on ? 'page' : undefined}
							class="inline-flex min-h-11 items-center border-b-2 text-sm font-medium transition-colors {option.on
								? 'border-zinc-900 text-zinc-900'
								: 'border-transparent text-zinc-500 hover:text-zinc-900'}"
						>
							{option.label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
	</div>

	{#if data.panel}
		<div class="mx-auto max-w-5xl space-y-6">
			<!-- The stop comes first while there is something to stop. -->
			{#if data.aiConfigured}<div class="max-w-3xl">{@render aiSection()}</div>{/if}
			<InstanceSettings {...data.panel} asksCode={data.reauthAsksCode} />
			{#if !data.aiConfigured}<div class="max-w-3xl">{@render aiSection()}</div>{/if}
		</div>
	{:else}
		{@render members()}
	{/if}
</main>

{#snippet members()}
	<!-- ============ DESKTOP (≥lg, unchanged) ============ -->
	<section class="mx-auto hidden max-w-5xl space-y-4 lg:block">
		{#if form?.temporaryPassword}
			<div class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
				<p class="font-medium">
					{m.admin_temp_password_for({ email: form.resetTargetEmail ?? '' })}
					<span class="font-mono text-base">{form.temporaryPassword}</span>
				</p>
				<p class="mt-1 text-xs text-amber-700">
					{m.admin_temp_password_notice()}
				</p>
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

		<div class="overflow-hidden rounded-lg border border-zinc-200 bg-white">
			<table class="w-full text-sm">
				<thead class={tableHead}>
					<tr>
						<th class="px-4 py-3">{m.admin_table_email()}</th>
						<th class="px-4 py-3">{m.admin_table_role()}</th>
						<th class="px-4 py-3">{m.admin_table_created()}</th>
						<th class="px-4 py-3">{m.admin_table_transactions()}</th>
						<th class="sr-only px-4 py-3">{m.admin_table_actions()}</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-zinc-100">
					{#each data.users as user (user.id)}
						<tr>
							<td class="px-4 py-3 text-zinc-900">
								<!-- « You » names the person, so it sits by the email, as on the card at 390. -->
								<span class="inline-flex items-center gap-2">
									{user.email}
									{#if user.id === data.currentUserId}
										<Badge tone="neutral">{m.admin_you()}</Badge>
									{/if}
								</span>
							</td>
							<td class="px-4 py-3">
								{#if user.role === 'ADMIN'}
									<Badge tone="neutral" solid>{roleName(user.role)}</Badge>
								{:else}
									<Badge tone="neutral" bordered>{roleName(user.role)}</Badge>
								{/if}
							</td>
							<td class="px-4 py-3 text-zinc-500">{formatDate(user.createdAt)}</td>
							<td class="px-4 py-3 text-zinc-500 tabular-nums">{user.transactionCount}</td>
							<td class="px-4 py-3">
								{#if user.id !== data.currentUserId}
									<RowActions
										name={user.email}
										actions={[
											{
												label: m.admin_reset_password(),
												icon: 'key',
												text: m.admin_reset_password_short(),
												onSelect: () => (resetTarget = user)
											},
											{
												label: m.common_delete(),
												icon: 'delete',
												text: m.common_delete(),
												onSelect: () => (deleteTarget = user)
											}
										]}
									/>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		{#if data.pagination.totalPages > 1}
			<div class="flex items-center justify-between gap-2">
				<p class="text-sm text-zinc-500">
					{m.admin_pagination_page({
						page: data.pagination.page,
						totalPages: data.pagination.totalPages
					})}
				</p>
				<div class="flex gap-2">
					<Button
						variant="secondary"
						size="sm"
						href={buildPageHref(data.pagination.page - 1)}
						disabled={!data.pagination.hasPrevious}
					>
						{m.transactions_previous()}
					</Button>
					<Button
						variant="secondary"
						size="sm"
						href={buildPageHref(data.pagination.page + 1)}
						disabled={!data.pagination.hasNext}
					>
						{m.transactions_next()}
					</Button>
				</div>
			</div>
		{/if}

		<div class="space-y-4 {cardBase} p-5">
			<div>
				<h2 class="text-lg font-bold">{m.admin_invitations_heading()}</h2>
				<p class="mt-1 text-sm text-zinc-500">{m.admin_invitations_subtitle()}</p>
			</div>

			<form method="POST" action="?/createInvitation" class="flex items-end gap-3">
				<label class="grid w-full max-w-md gap-1 text-sm font-medium">
					{m.admin_invitation_email_label()}
					<input
						class={inputBase}
						name="email"
						type="email"
						autocomplete="off"
						placeholder={m.admin_invitation_email_placeholder()}
					/>
				</label>
				<Button variant="secondary" type="submit" size="field">
					{m.admin_invitation_create()}
				</Button>
			</form>

			{#if form?.inviteError}
				<AlertBanner variant="error">{form.inviteError}</AlertBanner>
			{/if}

			{#if form?.inviteUrl}
				<div
					class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
				>
					<p class="flex items-start gap-1.5 font-medium">
						<svg
							class="mt-0.5 h-4 w-4 shrink-0"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="1.8"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M12 3.5 21 19H3L12 3.5Z" stroke-linejoin="round" />
							<path d="M12 9.5v4M12 16.5h.01" />
						</svg>
						{m.admin_invitation_created_notice()}
					</p>
					<div class="mt-2 flex items-center gap-2">
						<input
							class="w-full truncate rounded-md border border-amber-200 bg-white px-2 py-1 font-mono text-xs text-zinc-900"
							type="text"
							readonly
							value={form.inviteUrl}
							onclick={(event) => (event.currentTarget as HTMLInputElement).select()}
						/>
						<CopyButton value={form.inviteUrl} class="shrink-0" />
					</div>
					<p class="mt-1 text-xs text-amber-700">
						{m.admin_invitation_created_expiry({
							expiresAt: formatDateTime(form.inviteExpiresAt ?? new Date())
						})}
					</p>
				</div>
			{/if}

			{#if form?.revokeInviteError}
				<AlertBanner variant="error">{form.revokeInviteError}</AlertBanner>
			{/if}
			{#if form?.revokeInviteSuccess}
				<AlertBanner variant="success">{form.revokeInviteSuccess}</AlertBanner>
			{/if}

			{#if data.invitations.length > 0}
				<div class="overflow-hidden rounded-lg border border-zinc-200 bg-white">
					<table class="w-full text-sm">
						<thead class={tableHead}>
							<tr>
								<th class="px-4 py-3">{m.admin_table_email()}</th>
								<th class="px-4 py-3">{m.admin_invitation_expires()}</th>
								<th class="px-4 py-3">{m.admin_table_actions()}</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-zinc-100">
							{#each data.invitations as invitation (invitation.id)}
								<tr>
									<td class="px-4 py-3 text-zinc-900">
										{invitation.email ?? m.admin_invitation_generic_link()}
									</td>
									<td class="px-4 py-3 text-zinc-500">{formatDateTime(invitation.expiresAt)}</td>
									<td class="px-4 py-3">
										<button
											type="button"
											class="text-sm font-medium text-rose-600 hover:text-rose-700"
											onclick={() => (revokeInviteTarget = invitation)}
										>
											{m.admin_invitation_revoke()}
										</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<p class="text-sm text-zinc-500">{m.admin_invitations_empty()}</p>
			{/if}
		</div>
	</section>

	<!-- ============ MOBILE (<lg) ============ -->
	<section class="mx-auto max-w-4xl space-y-4 lg:hidden">
		{#if form?.temporaryPassword}
			<div class="rounded-xl border border-amber-200 bg-amber-50 p-4">
				<div
					class="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-amber-800 uppercase"
				>
					<svg
						class="h-3.5 w-3.5 shrink-0"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="1.8"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M12 3.5 21 19H3L12 3.5Z" />
						<path d="M12 9.5v4M12 16.5h.01" />
					</svg>
					{m.admin_temp_password_title()}
				</div>
				<p class="mt-1.5 text-sm text-amber-900">
					{m.admin_temp_password_prefix()}
					<span class="font-semibold">{form.resetTargetEmail}</span>
				</p>
				<div class="mt-3 flex items-center justify-between gap-3 rounded-xl bg-white px-4 py-3">
					<span class="truncate font-mono text-base font-semibold text-zinc-900">
						{form.temporaryPassword}
					</span>
					<CopyButton
						value={form.temporaryPassword}
						iconOnly
						label={m.admin_copy_password_aria()}
					/>
				</div>
				<p class="mt-2 text-xs text-amber-700">{m.admin_temp_password_notice_mobile()}</p>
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

		<div class="space-y-3">
			{#each data.users as user (user.id)}
				{@const isSelf = user.id === data.currentUserId}
				<!-- One anatomy for every user card (#1295): the email alone on its line, every badge
				     under it, the same ListCard insets whether or not the card has a menu. -->
				{#snippet userPrimary()}
					<span class="block truncate text-[15.5px] font-bold text-zinc-950">{user.email}</span>
					<div class="mt-1.5 flex flex-wrap items-center gap-1.5">
						<Badge tone="neutral" solid={user.role === 'ADMIN'} bordered={user.role !== 'ADMIN'}>
							{roleName(user.role)}
						</Badge>
						{#if isSelf}
							<Badge tone="neutral">{m.admin_you()}</Badge>
						{/if}
					</div>
					<p class="mt-1.5 text-[12.5px] text-zinc-500">
						{m.admin_table_created()}
						{formatDate(user.createdAt)} · {pluralTx(user.transactionCount)}
					</p>
				{/snippet}

				<ListCard
					menuLabel={isSelf ? undefined : m.common_actions_for({ name: user.email })}
					menuItems={isSelf
						? []
						: [
								{ label: m.admin_reset_password(), onSelect: () => (resetTarget = user) },
								{ label: m.common_delete(), danger: true, onSelect: () => (deleteTarget = user) }
							]}
				>
					{@render userPrimary()}
				</ListCard>
			{/each}
		</div>

		{#if data.pagination.totalPages > 1}
			<div class="flex items-center justify-between gap-2">
				<Button
					variant="secondary"
					class="h-11"
					href={buildPageHref(data.pagination.page - 1)}
					disabled={!data.pagination.hasPrevious}
				>
					{m.transactions_previous()}
				</Button>
				<p class="text-xs text-zinc-500">
					{m.admin_pagination_page({
						page: data.pagination.page,
						totalPages: data.pagination.totalPages
					})}
				</p>
				<Button
					variant="secondary"
					class="h-11"
					href={buildPageHref(data.pagination.page + 1)}
					disabled={!data.pagination.hasNext}
				>
					{m.transactions_next()}
				</Button>
			</div>
		{/if}

		<div class="space-y-4 {cardBase} p-5">
			<div>
				<h2 class="text-lg font-bold">{m.admin_invitations_heading()}</h2>
				<p class="mt-1 text-sm text-zinc-500">{m.admin_invitations_subtitle()}</p>
			</div>

			<form method="POST" action="?/createInvitation" class="space-y-2">
				<label class="grid gap-1 text-sm font-medium">
					{m.admin_invitation_email_label()}
					<input
						class={inputBase}
						name="email"
						type="email"
						autocomplete="off"
						placeholder={m.admin_invitation_email_placeholder()}
					/>
				</label>
				<Button variant="secondary" type="submit" class="h-11 w-full !rounded-xl">
					{m.admin_invitation_create()}
				</Button>
			</form>

			{#if form?.inviteError}
				<AlertBanner variant="error">{form.inviteError}</AlertBanner>
			{/if}

			{#if form?.inviteUrl}
				<div class="rounded-xl border border-amber-200 bg-amber-50 p-4">
					<p class="flex items-start gap-1.5 text-sm font-medium text-amber-900">
						<svg
							class="mt-0.5 h-4 w-4 shrink-0"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="1.8"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M12 3.5 21 19H3L12 3.5Z" stroke-linejoin="round" />
							<path d="M12 9.5v4M12 16.5h.01" />
						</svg>
						{m.admin_invitation_created_notice()}
					</p>
					<div class="mt-2 flex items-center justify-between gap-3 rounded-lg bg-white px-3 py-2">
						<span class="truncate font-mono text-xs text-zinc-900">{form.inviteUrl}</span>
						<CopyButton value={form.inviteUrl} variant="ghost" size="field" class="shrink-0" />
					</div>
					<p class="mt-2 text-xs text-amber-700">
						{m.admin_invitation_created_expiry({
							expiresAt: formatDateTime(form.inviteExpiresAt ?? new Date())
						})}
					</p>
				</div>
			{/if}

			{#if form?.revokeInviteError}
				<AlertBanner variant="error">{form.revokeInviteError}</AlertBanner>
			{/if}
			{#if form?.revokeInviteSuccess}
				<AlertBanner variant="success">{form.revokeInviteSuccess}</AlertBanner>
			{/if}

			{#if data.invitations.length > 0}
				<div class="space-y-2">
					{#each data.invitations as invitation (invitation.id)}
						<!-- Revoke stays always visible: unlike the other cards in this migration wave,
						     an invitation row has exactly one action — hiding a card's sole action
						     behind an expand tap adds friction with no decluttering benefit, since
						     there's nothing else on the card competing for space. -->
						<ListCard>
							<div class="flex items-center justify-between gap-3">
								<div class="min-w-0">
									<p class="truncate text-sm font-medium text-zinc-900">
										{invitation.email ?? m.admin_invitation_generic_link()}
									</p>
									<p class="text-xs text-zinc-500">
										{m.admin_invitation_expires()}
										{formatDateTime(invitation.expiresAt)}
									</p>
								</div>
								<button
									type="button"
									class="flex min-h-11 shrink-0 items-center text-sm font-medium text-rose-600 hover:text-rose-700 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 focus-visible:outline-none"
									onclick={() => (revokeInviteTarget = invitation)}
								>
									{m.admin_invitation_revoke()}
								</button>
							</div>
						</ListCard>
					{/each}
				</div>
			{:else}
				<p class="text-sm text-zinc-500">{m.admin_invitations_empty()}</p>
			{/if}
		</div>
	</section>
{/snippet}

<!-- Confirm suppression -->
<form method="POST" action="?/deleteUser">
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
						{ what: m.nav_transactions(), becomes: String(deleteTarget.transactionCount) },
						{ what: m.nav_categories(), becomes: String(deleteTarget.categoryCount) },
						{ what: m.nav_budgets(), becomes: String(deleteTarget.budgetCount) }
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
<form method="POST" action="?/resetPassword">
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

<!-- Confirm resuming AI (#986): the admin's own secrets, like the two dialogs above. -->
<form method="POST" action="?view=settings&/liftInferenceHalt">
	<ConfirmDialog
		open={resumeOpen}
		title={m.admin_ai_resume_confirm_title()}
		confirmLabel={m.admin_ai_resume()}
		onClose={() => (resumeOpen = false)}
	>
		<ReauthFields asksCode={data.reauthAsksCode} idPrefix="admin-ai-resume" />
	</ConfirmDialog>
</form>

<!-- Confirm invitation revocation -->
<form method="POST" action="?/revokeInvitation">
	<input type="hidden" name="invitationId" value={revokeInviteTarget?.id ?? ''} />
	<ConfirmDialog
		open={revokeInviteTarget !== null}
		title={m.admin_invitation_revoke_confirm_title()}
		description={m.admin_invitation_revoke_confirm_description()}
		confirmLabel={m.admin_invitation_revoke()}
		tone="danger"
		onClose={() => (revokeInviteTarget = null)}
	>
		{#if revokeInviteTarget}
			<p class="text-sm text-zinc-600">
				{m.admin_invitation_revoke_confirm_body({
					email: revokeInviteTarget.email ?? m.admin_invitation_generic_link()
				})}
			</p>
		{/if}
	</ConfirmDialog>
</form>
