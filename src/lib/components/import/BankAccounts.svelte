<script lang="ts">
	import { SUMMARY_ROWS } from '$lib/domain/paging';
	import * as m from '$lib/paraglide/messages';
	import type { BankConnectionAccountSummary } from '$lib/server/banking/sync/service';
	import Badge from '../ui/Badge.svelte';
	import SeeAll from '../ui/SeeAll.svelte';
	import TapLink from '../ui/TapLink.svelte';

	/** The accounts of one bank connection, and the way to link each to the net worth. */
	let {
		accounts,
		onLink
	}: {
		accounts: BankConnectionAccountSummary[];
		onLink: (account: BankConnectionAccountSummary) => void;
	} = $props();

	const uid = $props.id();
	let all = $state(false);
</script>

<div class="overflow-hidden rounded-xl border border-zinc-200">
	<p
		class="border-b border-zinc-200 px-3 py-2 text-[11px] font-bold tracking-wider text-zinc-500 uppercase"
	>
		{m.bank_connections_accounts_section_title()}
	</p>
	<ul id="accounts-{uid}" class="divide-y divide-zinc-100">
		{#each all ? accounts : accounts.slice(0, SUMMARY_ROWS) as account (account.id)}
			<li class="flex items-center justify-between gap-3 px-3 py-2.5">
				<div class="flex min-w-0 items-center gap-2">
					<p class="truncate text-sm text-zinc-700">{account.name}</p>
					{#if account.netWorthAccountId}
						<Badge tone="neutral">{m.net_worth_badge_connected()}</Badge>
					{/if}
				</div>
				<TapLink onclick={() => onLink(account)}>
					{account.netWorthAccountId
						? m.bank_connections_link_action_edit()
						: m.bank_connections_link_action()}
				</TapLink>
			</li>
		{/each}
	</ul>
	{#if accounts.length > SUMMARY_ROWS}
		<SeeAll count={accounts.length} controls="accounts-{uid}" bind:all foot />
	{/if}
</div>
