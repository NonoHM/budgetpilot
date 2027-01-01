<script lang="ts" module>
	/** Each one that changes a line goes with that line; `account` is about the whole account. */
	export type MemberActions = {
		role?: RowMenuItem;
		password?: RowMenuItem;
		sessions?: RowMenuItem;
		account: RowMenuItem[];
	};
</script>

<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { MemberRow } from '$lib/server/auth/members';
	import Modal from '$lib/components/Modal.svelte';
	import Button from '$lib/components/Button.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import ChangeRows, { type Change } from '$lib/components/ui/ChangeRows.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import type { RowMenuItem } from '$lib/components/ui/RowMenu.svelte';
	import { formatMoment, formatShortDate } from '$lib/domain/dateFormat';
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
		actions,
		onClose
	}: {
		member: MemberRow;
		self: boolean;
		/** None on the administrator's own account, which this page does not touch. */
		actions?: MemberActions;
		onClose: () => void;
	} = $props();

	const locale = getLocale();
	const number = new Intl.NumberFormat(locale);
	const day = (value: Date) => formatShortDate(new Date(value).toISOString().slice(0, 10), locale);

	const own = $derived(self ? shownIdentity : (text: string) => text);
	const name = $derived(personName(member));
	const password = $derived.by(() => {
		if (!member.mustChangePassword) return m.admin_member_password_set();
		const ends = member.temporaryPasswordExpiresAt;
		return ends && new Date(ends) > new Date()
			? m.admin_member_password_until({ at: formatMoment(ends, locale) })
			: m.admin_member_password_ended();
	});
	const access = $derived([
		{
			label: m.admin_table_role(),
			value: member.role === 'ADMIN' ? m.admin_role_admin() : m.admin_role_user(),
			action: actions?.role
		},
		{ label: m.admin_reset_password_short(), value: password, action: actions?.password },
		{
			label: m.admin_member_sessions(),
			value: number.format(member.sessionCount),
			action: actions?.sessions
		}
	]);
	const changes: Change[] = $derived(
		access.flatMap(({ action, ...line }) => (action ? [{ ...line, action }] : []))
	);
	const account = $derived([
		...access.filter(({ action }) => !action),
		...(member.birthDate
			? [{ label: m.profile_birth_short(), value: shownIdentity(day(member.birthDate)) }]
			: []),
		{ label: m.admin_table_created(), value: day(member.createdAt) },
		{
			label: m.admin_member_last_seen(),
			value: member.lastSeenAt ? day(member.lastSeenAt) : m.admin_member_last_seen_unknown()
		},
		...(member.suspendedAt
			? [{ label: m.admin_suspended_since(), value: day(member.suspendedAt) }]
			: []),
		{
			label: m.admin_member_two_factor(),
			value: member.twoFactor ? m.admin_member_on() : m.admin_member_off()
		},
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
	{#if self || member.suspendedAt}
		<div class="flex flex-wrap items-center gap-1.5 pb-1">
			{#if self}<Badge tone="neutral">{m.admin_you()}</Badge>{/if}
			{#if member.suspendedAt}<Badge tone="warning">{m.admin_suspended()}</Badge>{/if}
		</div>
	{/if}
	<div class="divide-y divide-zinc-100">
		{#if changes.length > 0}<div class="pb-2"><ChangeRows rows={changes} /></div>{/if}
		{@render lines(account)}
		{@render lines(held)}
	</div>
	{#if actions}
		<div data-card-foot class="grid grid-cols-2 gap-3 pt-2">
			{#each actions.account as { label, icon, danger, onSelect } (label)}
				<Button
					variant="secondary"
					class="inline-flex h-11 items-center justify-center gap-2 {danger
						? 'text-negative!'
						: ''}"
					onclick={onSelect}
				>
					{#if icon}<Icon name={icon} class="h-4.5 w-4.5 shrink-0" />{/if}
					{label}
				</Button>
			{/each}
		</div>
	{/if}
</Modal>
