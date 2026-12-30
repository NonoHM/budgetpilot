<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
	import * as m from '$lib/paraglide/messages';
	import type { WaitingReceipts } from '$lib/server/receipts/service';
	import AlertBanner from '../AlertBanner.svelte';
	import Button from '../Button.svelte';
	import Modal from '../Modal.svelte';
	import CheckRow from '../ui/CheckRow.svelte';
	import ReceiptFace from './ReceiptFace.svelte';

	/** Which of the receipts kept without a transaction go to the one on screen (#1759). */
	let {
		transaction,
		waiting,
		free,
		phase,
		error,
		onLink,
		onClose
	}: {
		/** The one they go to, as the member knows it. */
		transaction: string;
		waiting: WaitingReceipts;
		/** Places left on the transaction. */
		free: number;
		phase: 'idle' | 'busy' | 'error';
		error: string;
		onLink: (ids: string[]) => void;
		onClose: () => void;
	} = $props();

	const uid = $props.id();
	const ticked = new SvelteSet<string>();
	// One linked or deleted meanwhile has left the list, and is not sent.
	const chosen = $derived(waiting.receipts.filter(({ id }) => ticked.has(id)).map(({ id }) => id));
	const over = $derived(chosen.length > free);
</script>

<Modal
	open
	title={m.receipts_pick_title()}
	description={transaction}
	busy={phase === 'busy'}
	{onClose}
>
	<ul class="-mx-2 max-h-[50vh] overflow-y-auto px-5">
		{#each waiting.receipts as receipt (receipt.id)}
			<li>
				<CheckRow
					name="receiptId"
					value={receipt.id}
					checked={ticked.has(receipt.id)}
					onchange={(on) => (on ? ticked.add(receipt.id) : ticked.delete(receipt.id))}
					class="gap-3 py-2"
				>
					<ReceiptFace {receipt} />
					<span class="ml-auto"></span>
				</CheckRow>
			</li>
		{/each}
	</ul>
	{#if waiting.total > waiting.receipts.length}
		<p class="mt-2 text-xs text-zinc-500">
			{m.receipts_pick_recent({ count: waiting.receipts.length })}
		</p>
	{/if}

	{#if phase === 'error'}
		<AlertBanner variant="error" size="sm" class="mt-3">{error}</AlertBanner>
	{/if}
	<p id="over-{uid}" class="text-sm text-zinc-600" aria-live="polite">
		{#if over}
			<span class="mt-3 block">
				{m.receipts_error_too_many({ max: MAX_RECEIPTS_PER_TRANSACTION })}
			</span>
		{/if}
	</p>
	<div class="mt-4 flex justify-end gap-2">
		<Button variant="secondary" size="field" disabled={phase === 'busy'} onclick={onClose}>
			{m.common_cancel()}
		</Button>
		<Button
			size="field"
			softDisabled={chosen.length === 0 || over}
			loading={phase === 'busy'}
			aria-describedby="over-{uid}"
			onclick={() => onLink(chosen)}
		>
			{chosen.length > 0 ? m.receipts_link_count({ count: chosen.length }) : m.receipts_link()}
		</Button>
	</div>
</Modal>
