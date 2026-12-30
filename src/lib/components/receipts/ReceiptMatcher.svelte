<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { createDelayedFlag } from '$lib/delayedFlag.svelte';
	import { isPreviewable } from '$lib/domain/receipts/file';
	import { MAX_PROPOSED } from '$lib/domain/receipts/limits';
	import { receiptDay, transactionDay } from '$lib/i18n/receiptLabel';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import { formatCents } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { pressable } from '$lib/press';
	import { postReceipt } from '$lib/receipts/post';
	import type { ProposedTransaction } from '$lib/server/receipts/proposals';
	import type { WaitingReceipts } from '$lib/server/receipts/service';
	import AlertBanner from '../AlertBanner.svelte';
	import Modal from '../Modal.svelte';
	import Icon from '../ui/Icon.svelte';
	import MoneyInput from '../ui/MoneyInput.svelte';
	import Spinner from '../ui/Spinner.svelte';
	import TapLink from '../ui/TapLink.svelte';
	import ReceiptPhoto from './ReceiptPhoto.svelte';
	import { receiptButton, receiptPress } from './receiptStyles';

	/**
	 * Which transaction a waiting receipt belongs to (#1759): those close to the day it was added, then
	 * those of the amount read on it. A press links, and the page that hears it offers to undo.
	 */
	let {
		receipt,
		proposeAction,
		phase,
		error,
		onLink,
		onClose
	}: {
		receipt: WaitingReceipts['receipts'][number];
		proposeAction: string;
		phase: 'idle' | 'busy' | 'error';
		error: string;
		onLink: (transaction: ProposedTransaction) => void;
		onClose: () => void;
	} = $props();

	/** Long enough to type the next figure of an amount. */
	const TYPING_MS = 300;

	const uid = $props.id();
	const seen = $derived(receipt.available && isPreviewable(receipt.format));
	const day = $derived(receiptDay(receipt.addedAt));
	const file = $derived(resolve('/receipts/[id]', { id: receipt.id }));

	let amount = $state('');
	/** The last answer, with the amount it answers: another one may be on its way. */
	let found = $state<{ amount: string; transactions: ProposedTransaction[] } | null>(null);
	let refused = $state('');
	const invalid = $derived(refused === m.dashboard_error_invalid_amount());
	let pressed = $state('');
	/** Takes the place of the last answer once the next one takes long enough to be mistaken for it. */
	const slow = createDelayedFlag();
	let asked = 0;
	let typing: ReturnType<typeof setTimeout>;

	async function propose() {
		const turn = ++asked;
		const typed = amount.trim();
		const body = new FormData();
		body.set('receiptId', receipt.id);
		body.set('amount', typed);
		slow.set(true);
		const { refusal, data } = await postReceipt<{ proposed: ProposedTransaction[] }>(
			proposeAction,
			body,
			m.receipts_match_failed()
		);
		// Typed further, or closed, since.
		if (turn !== asked) return;
		slow.set(false);
		refused = refusal ?? '';
		found = data ? { amount: typed, transactions: data.proposed } : null;
	}

	function type() {
		clearTimeout(typing);
		// What is on its way answers another amount.
		asked++;
		typing = setTimeout(propose, TYPING_MS);
	}

	onMount(propose);
	onDestroy(() => {
		clearTimeout(typing);
		asked = -1;
		slow.destroy();
	});

	function link(transaction: ProposedTransaction) {
		if (phase === 'busy') return;
		pressed = transaction.id;
		onLink(transaction);
	}
</script>

<Modal
	open
	title={m.receipts_match_title()}
	description={receipt.fileName}
	busy={phase === 'busy'}
	mobileFullscreen
	widthClass={seen ? 'lg:max-w-3xl' : ''}
	{onClose}
>
	<div class={seen ? 'grid gap-4 lg:grid-cols-2 lg:gap-6' : 'grid gap-4'}>
		{#if seen}
			<ReceiptPhoto {receipt} heightClass="max-h-[28vh] lg:max-h-[60vh]" />
		{:else if receipt.available}
			<a
				href={file}
				download
				class="{receiptButton} justify-self-start border border-zinc-300 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
			>
				<Icon name="download" />
				{m.receipts_download()}
			</a>
		{/if}
		<!-- A height of its own, or the field would move each time the list gets longer or shorter. -->
		<div class="min-w-0 lg:-mx-2 lg:h-[60vh] lg:overflow-y-auto lg:px-2 lg:pt-1">
			<MoneyInput
				name="amount"
				label={m.receipts_match_amount()}
				required={false}
				currency={baseDenomination().currency}
				bind:value={amount}
				oninput={type}
				error={invalid ? refused : undefined}
			/>
			{#if refused && !invalid}
				<AlertBanner variant="error" size="sm" class="mt-3">
					{refused}
					{#snippet action()}
						<TapLink onclick={propose} class="-my-2.5">{m.common_retry()}</TapLink>
					{/snippet}
				</AlertBanner>
			{/if}

			<!-- Said again when the answer changes, not each row of it. -->
			<p id="found-{uid}" class="mt-4 text-sm text-zinc-600" aria-live="polite">
				{#if slow.shown}
					<!-- Nothing: the list it names is gone. -->
				{:else if found && found.transactions.length === 0}
					{found.amount
						? m.receipts_match_none_amount()
						: m.receipts_match_none_around({ date: day })}
				{:else if found}
					{found.amount ? m.receipts_match_same_amount() : m.receipts_match_around({ date: day })}
				{/if}
			</p>
			{#if slow.shown}
				<div class="flex justify-center py-6"><Spinner /></div>
			{:else if found && found.transactions.length > 0}
				<ul
					class="-mx-2 mt-1 divide-y divide-zinc-100"
					aria-labelledby="found-{uid}"
					data-testid="receipt-matches"
				>
					{#each found.transactions as transaction (transaction.id)}
						<li>
							<button
								type="button"
								use:pressable
								class="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-zinc-50 {receiptPress} focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none aria-disabled:cursor-default aria-disabled:opacity-60"
								aria-disabled={phase === 'busy' || undefined}
								onclick={() => link(transaction)}
							>
								<span class="min-w-0 flex-1">
									<span class="block truncate text-sm font-medium text-zinc-900">
										{transaction.label}
									</span>
									<span class="flex items-center gap-1.5 text-xs text-zinc-500">
										{transactionDay(transaction.date)}
										{#if transaction.hasReceipt}
											<Icon name="paperclip" class="h-3.5 w-3.5" />
											<span class="sr-only">{m.receipts_attached_aria()}</span>
										{/if}
									</span>
								</span>
								{#if phase === 'busy' && pressed === transaction.id}<Spinner />{/if}
								<span class="shrink-0 text-sm font-semibold text-zinc-900 tabular-nums">
									{formatCents(transaction.amountCents, getLocale(), transaction)}
								</span>
							</button>
						</li>
					{/each}
				</ul>
				{#if found.transactions.length === MAX_PROPOSED}
					<p class="mt-2 text-xs text-zinc-500">
						{m.receipts_match_closest({ count: MAX_PROPOSED })}
					</p>
				{/if}
			{/if}
			{#if phase === 'error'}
				<AlertBanner variant="error" size="sm" class="mt-3">{error}</AlertBanner>
			{/if}
		</div>
	</div>
</Modal>
