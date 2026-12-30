<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
	import * as m from '$lib/paraglide/messages';
	import { portal } from '$lib/portal';
	import { pressable } from '$lib/press';
	import { postReceipt } from '$lib/receipts/post';
	import type { ReceiptItem, WaitingReceipts } from '$lib/server/receipts/service';
	import AlertBanner from './AlertBanner.svelte';
	import ReceiptAdd from './receipts/ReceiptAdd.svelte';
	import ReceiptPicker from './receipts/ReceiptPicker.svelte';
	import ReceiptRows from './receipts/ReceiptRows.svelte';
	import { receiptButton, receiptPress } from './receipts/receiptStyles';
	import Icon from './ui/Icon.svelte';
	import IconButton from './ui/IconButton.svelte';
	import InfoTip from './ui/InfoTip.svelte';
	import UndoButton from './ui/UndoButton.svelte';

	/**
	 * The receipts of one transaction (#1459), the same component in the desktop panel and the phone's
	 * sheet: added from the device, or chosen among those kept without a transaction (#1759).
	 */
	let {
		transactionId,
		transactionText,
		receipts,
		waiting,
		maxBytes,
		attachAction,
		linkAction,
		unlinkAction,
		deleteAction,
		onLateRefusal
	}: {
		transactionId: string;
		/** The transaction as the member knows it: its name and amount. */
		transactionText: string;
		receipts: ReceiptItem[];
		waiting: WaitingReceipts;
		maxBytes: number;
		attachAction: string;
		linkAction: string;
		unlinkAction: string;
		deleteAction: string;
		/** What was refused after its panel was closed, for the page to say. */
		onLateRefusal: (line: string) => void;
	} = $props();

	const uid = $props.id();
	let sectionEl = $state<HTMLElement | null>(null);
	const free = $derived(MAX_RECEIPTS_PER_TRANSACTION - receipts.length);

	let picking = $state(false);
	let phase = $state<'idle' | 'busy' | 'error'>('idle');
	let linkError = $state('');
	let linked = $state(0);
	let gone = false;
	onDestroy(() => (gone = true));

	async function link(ids: string[]) {
		phase = 'busy';
		const body = new FormData();
		body.set('transactionId', transactionId);
		for (const id of ids) body.append('receiptId', id);
		const { refusal, answered } = await postReceipt(
			linkAction,
			body,
			m.receipts_error_link_failed()
		);
		// Also after a refusal: some may have been linked before it, or be gone.
		if (answered) await invalidateAll();
		if (gone) {
			if (refusal !== null) onLateRefusal(refusal);
			return;
		}
		if (refusal !== null) {
			linkError = refusal;
			phase = 'error';
			return;
		}
		linked = ids.length;
		unlinked = '';
		closePicker();
		await tick();
		// The button that opened the window may have left with the last receipt.
		sectionEl?.focus();
	}

	/** The receipt on its way out or back, the one let go, and what went wrong with either. */
	let moving = $state('');
	let unlinked = $state('');
	let unlinkError = $state('');

	/** Lets one go, or takes back the one just let go: a mistake here is undone, so it is not asked. */
	async function move(id: string, back = false) {
		if (moving) return;
		moving = id;
		unlinkError = '';
		const body = new FormData();
		body.set('transactionId', transactionId);
		body.set('receiptId', id);
		const { refusal, answered } = await postReceipt(
			back ? linkAction : unlinkAction,
			body,
			back ? m.receipts_error_link_failed() : m.receipts_unlink_failed()
		);
		if (refusal === null) unlinked = back ? '' : id;
		if (answered) await invalidateAll();
		if (gone) {
			if (refusal !== null) onLateRefusal(refusal);
			return;
		}
		moving = '';
		if (refusal !== null) {
			unlinkError = refusal;
			// Refused for good: only a lost answer leaves something to press again.
			if (answered) unlinked = '';
			return;
		}
		await tick();
		sectionEl?.focus();
	}

	function closePicker() {
		picking = false;
		phase = 'idle';
	}

	/** Heard here and no further: the sheet behind closes on the same key. */
	function handleDialogKey(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		event.stopPropagation();
		if (phase !== 'busy') closePicker();
	}
</script>

<section
	bind:this={sectionEl}
	tabindex="-1"
	aria-labelledby="receipts-{uid}"
	class="rounded-xl border border-zinc-200 p-3 focus:outline-none"
	data-testid="receipts"
>
	<div class="flex items-center justify-between">
		<h3 id="receipts-{uid}" class="m-0 text-sm font-semibold text-zinc-900">
			{m.receipts_heading()}
		</h3>
		<span class="-my-3 -mr-2">
			<InfoTip text={m.receipts_info({ max: maxBytes / 1_000_000 })} />
		</span>
	</div>

	{#if receipts.length > 0}
		<div class="mt-1">
			<ReceiptRows
				{receipts}
				{deleteAction}
				onDeleted={() => sectionEl?.focus()}
				dealtWith={unlinked}
			>
				{#snippet action({ id, fileName })}
					{@const label = m.receipts_unlink_aria({ name: fileName })}
					<IconButton class="shrink-0" {label} title={label} onclick={() => move(id)}>
						<Icon name="unlink" />
					</IconButton>
				{/snippet}
			</ReceiptRows>
		</div>
	{/if}

	{#if unlinkError}
		<AlertBanner variant="error" size="sm" class="mt-2" onDismiss={() => (unlinkError = '')}>
			{unlinkError}
		</AlertBanner>
	{/if}
	{#if unlinked}
		<AlertBanner
			variant="success"
			size="sm"
			class="mt-2"
			autoDismissMs={Infinity}
			onDismiss={() => (unlinked = '')}
		>
			{m.receipts_unlink_done()}
			{#snippet action()}
				<UndoButton busy={moving !== ''} onclick={() => move(unlinked, true)} />
			{/snippet}
		</AlertBanner>
	{/if}

	<ReceiptAdd
		action={attachAction}
		fields={{ transactionId }}
		held={receipts.length}
		limit={MAX_RECEIPTS_PER_TRANSACTION}
		{maxBytes}
		dropArea={sectionEl}
		{onLateRefusal}
	/>

	{#if waiting.total > 0 && free > 0}
		<button
			type="button"
			use:pressable
			class="{receiptButton} {receiptPress} mt-2 w-full border border-zinc-300 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
			onclick={() => (picking = true)}
		>
			<Icon name="receipts" />
			{m.receipts_pick({ count: waiting.total })}
		</button>
	{/if}
	<span class="sr-only" aria-live="polite">
		{#if linked > 0}
			{linked === 1 ? m.receipts_added_one() : m.receipts_added_many({ count: linked })}
		{/if}
	</span>
</section>

{#if picking}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div use:portal onkeydown={handleDialogKey}>
		<ReceiptPicker
			transaction={transactionText}
			{waiting}
			{free}
			{phase}
			error={linkError}
			onLink={link}
			onClose={closePicker}
		/>
	</div>
{/if}
