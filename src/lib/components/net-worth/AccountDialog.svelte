<script lang="ts" module>
	import type { LoanTerms } from '$lib/domain/loan';
	import type { NetWorthAccountType } from '$lib/domain/netWorth';
	import type { TrackedPlan } from '$lib/domain/payoffPlan';

	interface LoanPayment {
		label: string;
		amountCents: number;
	}

	export interface EditedAccount {
		id: string;
		name: string;
		type: NetWorthAccountType;
		/** Its balance as the field shows it. */
		balanceEuros: string;
		currency: string;
		exponent: number;
		/** A bank connection states its balance. */
		synced: boolean;
		/** Its positions state its type and its balance (#1460). */
		hasPositions: boolean;
		debt: { balanceCents: number; since: string; terms: LoanTerms | null } | null;
		/** What it follows without a due day (#191). */
		plan: TrackedPlan | null;
		/** For a checking account: the most it owed this month, besides the balance typed. */
		lowCents: number | null;
	}
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import CurrencyPicker from '$lib/components/ui/CurrencyPicker.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { denominationOf } from '$lib/domain/currencies';
	import { sameDenomination, type Denomination } from '$lib/domain/money';
	import {
		isLinkableNetWorthAccountType,
		NET_WORTH_ACCOUNT_TYPES,
		parseNetWorthBalanceCents
	} from '$lib/domain/netWorth';
	import { canHoldPlan, owedCents } from '$lib/domain/payoffPlan';
	import { netWorthAccountTypeLabel } from '$lib/domain/netWorthLabels';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import { inputBase } from '$lib/styles';
	import RepaymentFields from './RepaymentFields.svelte';

	/** A net worth account, new or edited. It posts to `?/create` or `?/update` of the page it is on. */
	let {
		account,
		connected = false,
		openLoan = false,
		planPaymentCents,
		sayToday = false,
		base,
		today,
		findLoanPayment,
		error,
		onClose
	}: {
		account: EditedAccount | null;
		/** The member's own entries already feed it. */
		connected?: boolean;
		/** Opened to say how the debt is repaid. */
		openLoan?: boolean;
		/** A payment to open its plan on, in place of the one kept. */
		planPaymentCents?: number;
		/** Opened to say the balance of today, which counts even when it did not move. */
		sayToday?: boolean;
		/** The member's base, which a new account starts in. */
		base: Denomination;
		/** The server's day, which the balance shown was worked out for. */
		today: string;
		/** Looks for a payment to offer. Asked for a debt only: it reads a year of transactions. */
		findLoanPayment?: () => Promise<LoanPayment | null>;
		error?: string;
		onClose: () => void;
	} = $props();

	const typeOptions = NET_WORTH_ACCOUNT_TYPES.map((type) => ({
		value: type,
		label: netWorthAccountTypeLabel(type)
	}));

	let type = $state<NetWorthAccountType>(
		untrack(() => account?.type ?? NET_WORTH_ACCOUNT_TYPES[0])
	);
	// #1451: a new account is in the member's base unless they pick another.
	let name = $state(untrack(() => account?.name ?? ''));
	let currency = $state(untrack(() => account?.currency ?? base.currency));
	let balance = $state(untrack(() => account?.balanceEuros ?? ''));
	let asOfDate = $state(untrack(() => (sayToday ? today : '')));
	let connect = $state(untrack(() => connected));
	let submitting = $state(false);
	/** With positions, a balance can only be one of a past day. */
	let past = $state(false);
	const yesterday = $derived(new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10));
	function openPast() {
		past = true;
		balance = '';
	}

	const kinds = $derived(type === 'debt' && !account?.synced ? 'both' : 'plan');
	let detected = $state<LoanPayment | null>(null);
	let asked = false;
	$effect(() => {
		if (kinds === 'plan' || asked) return;
		asked = true;
		findLoanPayment?.().then((found) => (detected = found));
	});

	const title = $derived(
		account ? m.net_worth_modal_update_title() : m.net_worth_modal_create_title()
	);
	const denomination = $derived(account ?? denominationOf(currency) ?? base);
	const standing = $derived.by(() => {
		const debt = account?.debt;
		return debt?.terms
			? { balanceCents: debt.balanceCents, day: debt.since, terms: debt.terms }
			: null;
	});
	/** What a loan starts from: a balance left as shown is the one last entered, on its own day. */
	const from = $derived.by(() => {
		const balanceCents = parseNetWorthBalanceCents(balance, denomination);
		// In cents, as the server compares them: « 1200 » is the « 1 200,00 » shown.
		if (account?.debt && type === account.type && !asOfDate) {
			const shown = parseNetWorthBalanceCents(account.balanceEuros, denomination);
			if (balanceCents === shown) {
				return { balanceCents: account.debt.balanceCents, day: account.debt.since };
			}
		}
		return balanceCents === null ? null : { balanceCents, day: asOfDate || today };
	});
	/** What a plan starts from: the balance typed, or for an overdraft the lowest of the month. */
	const owed = $derived.by(() => {
		const balanceCents = parseNetWorthBalanceCents(balance, denomination);
		if (balanceCents === null || !canHoldPlan(type)) return null;
		const typed = owedCents(type, balanceCents);
		const low = type === 'checking' && account?.type === type ? account.lowCents : null;
		return { owedCents: Math.max(typed, low ?? typed), day: asOfDate || today };
	});
	const kept = $derived(account && account.type === type ? (account.plan?.plan ?? null) : null);
	/** The plan as its page shows it, or will with the balance typed. */
	const current = $derived.by(() => {
		if (!kept || !account?.plan || !owed) return null;
		const shown = parseNetWorthBalanceCents(account.balanceEuros, denomination);
		const same = !asOfDate && parseNetWorthBalanceCents(balance, denomination) === shown;
		return same ? account.plan : { ...account.plan, latest: owed };
	});
	const description = $derived(
		account?.hasPositions ? m.positions_account_description() : undefined
	);
	/** An account that owes nothing has nothing to say about it, unless it already follows a plan. */
	const repayable = $derived(
		type === 'debt' || (type === 'checking' && (kept !== null || (owed?.owedCents ?? 0) > 0))
	);
</script>

<Modal open={true} {title} {description} variant="compact" {onClose}>
	<div class="mb-4 lg:hidden" aria-hidden="true">
		<p class="font-heading text-lg font-bold text-zinc-950">{title}</p>
		{#if description}<p class="mt-1 text-sm text-zinc-500">{description}</p>{/if}
	</div>
	<form
		method="POST"
		action={account ? '?/update' : '?/create'}
		class="space-y-4"
		use:enhance={() => {
			submitting = true;
			return async ({ result, update }) => {
				// What was typed stays under a refusal, and a dialog that closes needs no reset.
				await update({ reset: false });
				submitting = false;
				if (result.type === 'success') onClose();
			};
		}}
	>
		{#if account}
			<input type="hidden" name="id" value={account.id} />
			<input type="hidden" name="shownOn" value={today} />
		{/if}
		<label class="block text-xs font-medium text-zinc-600">
			{m.net_worth_field_name()}
			<input
				type="text"
				name="name"
				class="mt-1.5 w-full {inputBase}"
				bind:value={name}
				placeholder={account ? undefined : m.net_worth_field_name_placeholder()}
				required
			/>
		</label>
		{#if account?.hasPositions}
			<input type="hidden" name="type" value={type} />
		{:else}
			<div class="text-xs font-medium text-zinc-600">
				<div class="flex h-4 items-center">
					{m.net_worth_field_type()}
					{#if !account && type === 'investment'}
						<InfoTip text={m.net_worth_positions_after()} />
					{/if}
				</div>
				<div class="mt-1.5">
					<Select
						name="type"
						bind:value={type}
						options={typeOptions}
						ariaLabel={m.net_worth_field_type()}
					/>
				</div>
			</div>
		{/if}
		{#if !account}
			<div class="text-xs font-medium text-zinc-600">
				<p class="mb-1.5">{m.net_worth_field_currency()}</p>
				<CurrencyPicker
					name="currency"
					bind:value={currency}
					ariaLabel={m.net_worth_field_currency()}
				/>
			</div>
		{/if}
		{#if account?.hasPositions && !past}
			<!-- As shown, it states nothing: today's balance is the positions'. -->
			<input type="hidden" name="balance" value={account.balanceEuros} />
			<TapLink onclick={openPast}>{m.positions_past_balance()}</TapLink>
		{:else}
			<MoneyInput
				name="balance"
				label={type === 'debt' ? m.loan_balance_label() : m.net_worth_field_balance()}
				labelClass="text-xs font-medium text-zinc-600"
				bind:value={balance}
				{currency}
				allowZero={true}
				allowNegative={true}
			/>
			{#if repayable && account && asOfDate && asOfDate < today}
				<p class="text-xs text-zinc-500">{m.loan_past_day()}</p>
			{:else if repayable}
				<RepaymentFields
					{name}
					{kinds}
					{owed}
					plan={kept && planPaymentCents ? { ...kept, paymentCents: planPaymentCents } : kept}
					{current}
					{from}
					{denomination}
					{today}
					{standing}
					detected={sameDenomination(denomination, base) ? detected : null}
					startOpen={openLoan}
				/>
			{/if}
			<div class="text-xs font-medium text-zinc-600">
				<div class="flex h-4 items-center">
					<label for="as-of-date">
						{past ? m.positions_past_day() : m.net_worth_field_as_of_date()}
					</label>
					{#if !past}<InfoTip text={m.net_worth_field_as_of_date_hint()} />{/if}
				</div>
				<input
					id="as-of-date"
					type="date"
					name="asOfDate"
					max={past ? yesterday : today}
					required={past}
					class="mt-1.5 w-full {inputBase}"
					bind:value={asOfDate}
				/>
			</div>
		{/if}
		{#if isLinkableNetWorthAccountType(type)}
			<div
				class="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 px-3.5 py-3"
			>
				<div class="flex h-4 min-w-0 items-center text-xs font-medium text-zinc-900">
					{m.net_worth_field_connect_title()}
					<InfoTip text={m.net_worth_field_connect_description()} />
				</div>
				<input type="hidden" name="connectToTransactions" value={connect.toString()} />
				<Switch
					checked={connect}
					ariaLabel={m.net_worth_field_connect_title()}
					onchange={(next) => (connect = next)}
				/>
			</div>
		{/if}
		{#if error}
			<AlertBanner variant="error">{error}</AlertBanner>
		{/if}
		<div
			class="flex gap-2 border-t border-zinc-100 pt-3 lg:items-center lg:justify-end lg:border-0 lg:pt-1"
		>
			<TapLink class="flex-1 justify-center lg:flex-none" onclick={onClose} disabled={submitting}>
				{m.common_cancel()}
			</TapLink>
			<Button type="submit" class="flex-1 lg:flex-none" loading={submitting}>
				{account ? m.net_worth_submit_update() : m.common_save()}
			</Button>
		</div>
	</form>
</Modal>
