<script lang="ts" module>
	import * as m from '$lib/paraglide/messages';
	import type { MemberRow } from '$lib/server/auth/members';

	/** What changing the role of this account is called, in its card and in its menu. */
	export const roleChange = ({ role }: Pick<MemberRow, 'role'>) =>
		role === 'ADMIN' ? m.admin_role_revoke() : m.admin_role_grant();
</script>

<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { personName } from '$lib/domain/personName';
	import { shownIdentity } from '$lib/shownIdentity';
	import { getLocale } from '$lib/paraglide/runtime';

	/**
	 * All an administrator may know of one account (#1878). The list already read it with its fifty
	 * rows, so the card opens without asking the server. It counts what the account holds and never
	 * shows it: no amount, no label.
	 */
	let {
		member,
		self,
		onClose,
		onRole,
		onReset,
		onDelete
	}: {
		member: MemberRow;
		/** The administrator's own account, which no action of this page touches. */
		self: boolean;
		onClose: () => void;
		onRole: () => void;
		onReset: () => void;
		onDelete: () => void;
	} = $props();

	const locale = getLocale();
	const number = new Intl.NumberFormat(locale);
	const day = (value: Date) => formatShortDate(new Date(value).toISOString().slice(0, 10), locale);

	const own = $derived(self ? shownIdentity : (text: string) => text);
	const name = $derived(personName(member));
	const account = $derived([
		...(member.birthDate
			? [{ label: m.profile_birth_short(), value: shownIdentity(day(member.birthDate)) }]
			: []),
		{ label: m.admin_table_created(), value: day(member.createdAt) },
		{
			label: m.admin_member_last_seen(),
			value: member.lastSeenAt ? day(member.lastSeenAt) : m.admin_member_last_seen_unknown()
		},
		{ label: m.admin_member_sessions(), value: number.format(member.sessionCount) },
		{
			label: m.admin_member_two_factor(),
			value: member.twoFactor ? m.admin_member_on() : m.admin_member_off()
		},
		...(member.mustChangePassword
			? [{ label: m.admin_reset_password_short(), value: m.admin_member_password_temporary() }]
			: []),
		{ label: m.admin_member_tokens(), value: number.format(member.tokenCount) }
	]);
	const held = $derived([
		{ label: m.nav_transactions(), value: number.format(member.transactionCount) },
		{ label: m.nav_categories(), value: number.format(member.categoryCount) },
		{ label: m.nav_budgets(), value: number.format(member.budgetCount) }
	]);
</script>

{#snippet lines(rows: { label: string; value: string }[])}
	<dl class="space-y-2.5 py-4 text-sm">
		{#each rows as { label, value } (label)}
			<div class="flex items-baseline justify-between gap-4">
				<dt class="text-zinc-600">{label}</dt>
				<dd class="text-right font-medium text-zinc-900 tabular-nums">{value}</dd>
			</div>
		{/each}
	</dl>
{/snippet}

<Modal
	open
	title={own(name ?? member.email)}
	widthClass="max-lg:rounded-3xl lg:rounded-xl"
	{onClose}
>
	{#if name}<p class="mb-3 text-sm wrap-anywhere text-zinc-600">{own(member.email)}</p>{/if}
	<div class="flex min-h-11 flex-wrap items-center gap-x-1.5">
		<Badge tone="neutral" solid={member.role === 'ADMIN'} bordered={member.role !== 'ADMIN'}>
			{member.role === 'ADMIN' ? m.admin_role_admin() : m.admin_role_user()}
		</Badge>
		{#if self}
			<Badge tone="neutral">{m.admin_you()}</Badge>
		{:else}
			<!-- Beside the role it changes (#438): the two at the foot act on the account. -->
			<TapLink class="ml-auto" onclick={onRole}>{roleChange(member)}</TapLink>
		{/if}
	</div>
	<div class="divide-y divide-zinc-100">
		{@render lines(account)}
		{@render lines(held)}
		{#if !self}
			<div class="-mb-2 flex flex-wrap items-center justify-between gap-x-4 pt-2">
				<TapLink onclick={onReset}>{m.admin_reset_password()}</TapLink>
				<TapLink onclick={onDelete} tone="danger">{m.common_delete()}</TapLink>
			</div>
		{/if}
	</div>
</Modal>
