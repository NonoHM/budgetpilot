<script lang="ts">
	import { resolve } from '$app/paths';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import AccountDialog from '$lib/components/net-worth/AccountDialog.svelte';
	import LoanDetails from '$lib/components/net-worth/LoanDetails.svelte';
	import Positions from '$lib/components/net-worth/Positions.svelte';
	import PlanDetails from '$lib/components/net-worth/PlanDetails.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import * as m from '$lib/paraglide/messages';
	import { pageShell, pageTitle } from '$lib/styles';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	/** The rate shown in a window; the server reads its own on save. */
	async function findExchange(currency: string) {
		try {
			const path = resolve('/net-worth/[accountId]/exchange', { accountId: data.account.id });
			const response = await fetch(`${path}?${new URLSearchParams({ currency })}`);
			return response.ok ? await response.json() : null;
		} catch {
			return null;
		}
	}

	/** Securities, or one price, from the source in force. The server asks it, never the browser. */
	async function findPrice(what: { q: string } | { code: string }) {
		try {
			const path = resolve('/net-worth/[accountId]/price', { accountId: data.account.id });
			const body = new URLSearchParams(what);
			const response = await fetch(path, { method: 'POST', body });
			return response.ok ? await response.json() : null;
		} catch {
			return null;
		}
	}

	const formError = $derived(form && 'error' in form ? form.error : undefined);
	/** The dialog, opened on its repayment. A card or an overdraft only needs its balance. */
	let editing = $state<{
		openLoan?: boolean;
		planPaymentCents?: number;
		sayToday?: boolean;
	} | null>(null);
</script>

<svelte:head><title>{data.account.name} - BudgetPilot</title></svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-4xl space-y-6">
		<div>
			<PageTrail of="/net-worth/[accountId]" />
			<div class="flex items-center justify-between gap-4">
				<h1 class="{pageTitle} min-w-0 truncate">{data.account.name}</h1>
				<IconButton label={m.common_edit()} onclick={() => (editing = { openLoan: true })}>
					<Icon name="edit" />
				</IconButton>
			</div>
		</div>
		{#if formError && !editing}
			<AlertBanner variant="error">{formError}</AlertBanner>
		{/if}
		{#if data.loan}
			<LoanDetails account={data.account} {...data.loan} today={data.today} />
		{:else if data.plan}
			<PlanDetails
				account={data.account}
				tracked={data.plan}
				today={data.today}
				onupdate={() => (editing = { sayToday: true })}
				onadjust={(planPaymentCents) => (editing = { planPaymentCents })}
			/>
		{:else if data.holdings}
			<Positions
				denomination={data.account}
				holdings={data.holdings}
				priceSource={data.priceSource}
				{findExchange}
				{findPrice}
			/>
		{/if}
	</section>
</main>

{#if editing}
	<AccountDialog
		account={data.account}
		connected={data.connected}
		openLoan={editing.openLoan || editing.planPaymentCents !== undefined}
		planPaymentCents={editing.planPaymentCents}
		sayToday={editing.sayToday}
		base={data.base}
		today={data.today}
		error={formError}
		onClose={() => (editing = null)}
	/>
{/if}
