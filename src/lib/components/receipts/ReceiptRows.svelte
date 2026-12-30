<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { isPreviewable } from '$lib/domain/receipts/file';
	import { rowLeave } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { portal } from '$lib/portal';
	import { pressable } from '$lib/press';
	import { postReceipt } from '$lib/receipts/post';
	import ConfirmDialog from '../ConfirmDialog.svelte';
	import Modal from '../Modal.svelte';
	import Icon from '../ui/Icon.svelte';
	import IconButton from '../ui/IconButton.svelte';
	import ReceiptFace, { receiptDetail, type ShownReceipt } from './ReceiptFace.svelte';
	import { receiptButton, receiptPress } from './receiptStyles';

	/** Receipts to look at, download or delete. */
	let {
		receipts,
		deleteAction,
		onDeleted
	}: {
		receipts: ShownReceipt[];
		deleteAction: string;
		/** The row that opened the dialog is gone: the focus needs a place to go. */
		onDeleted: () => void;
	} = $props();

	let previewed = $state<ShownReceipt | null>(null);
	/** The class that enlarges the photo on screen, or none when it is shown whole. */
	let zoom = $state('');
	let deleting = $state<ShownReceipt | null>(null);
	/** The one just deleted here, whose row closes instead of vanishing. */
	let removed = $state('');
	let deletePhase = $state<'idle' | 'busy' | 'error'>('idle');
	let deleteError = $state('');
	let gone = false;
	onDestroy(() => (gone = true));

	/** What a row shows, so its accessible name holds the visible text (WCAG 2.5.3, Label in Name). */
	const shownText = (receipt: ShownReceipt) => `${receipt.fileName} ${receiptDetail(receipt)}`;

	function open(receipt: ShownReceipt) {
		zoom = '';
		previewed = receipt;
	}

	/** To the full width, which is what makes a long receipt readable; past it when already there. */
	function toggleZoom(event: MouseEvent & { currentTarget: HTMLElement }) {
		const image = event.currentTarget.firstElementChild!;
		const fills = image.clientWidth > event.currentTarget.clientWidth * 0.9;
		zoom = zoom ? '' : fills ? 'w-[200%]' : 'w-full';
	}

	async function confirmDelete() {
		if (!deleting) return;
		deletePhase = 'busy';
		const body = new FormData();
		body.set('receiptId', deleting.id);
		const { id } = deleting;
		const { refusal, answered } = await postReceipt(
			deleteAction,
			body,
			m.receipts_error_delete_failed()
		);
		if (refusal === null) removed = id;
		if (answered) await invalidateAll();
		// No longer in the list, or the list itself gone with its last row: deleted before, by another
		// tab or by a request whose answer was lost.
		if (refusal !== null && !gone && receipts.some((receipt) => receipt.id === id)) {
			deleteError = refusal;
			deletePhase = 'error';
			return;
		}
		closeDelete();
		await tick();
		onDeleted();
	}

	function closeDelete() {
		deleting = null;
		deletePhase = 'idle';
	}

	/** Heard here and no further: the sheet behind closes on the same key. */
	function handleDialogKey(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		event.stopPropagation();
		if (deletePhase === 'busy') return;
		previewed = null;
		closeDelete();
	}

	const row = `-mx-1 flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-1 text-left hover:bg-zinc-50 ${receiptPress} focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none`;
</script>

{#if receipts.length > 0}
	<ul class="mt-1 divide-y divide-zinc-100">
		{#each receipts as receipt (receipt.id)}
			<li class="flex items-center gap-1 py-1" out:rowLeave={{ dealtWith: removed === receipt.id }}>
				{#if !receipt.available}
					<span class="flex min-h-11 min-w-0 flex-1 items-center gap-3">
						<ReceiptFace {receipt} />
					</span>
				{:else if isPreviewable(receipt.format)}
					<button
						type="button"
						use:pressable
						class={row}
						aria-label={m.receipts_open_aria({ name: shownText(receipt) })}
						onclick={() => open(receipt)}
					>
						<ReceiptFace {receipt} />
					</button>
				{:else}
					<a
						href={resolve('/receipts/[id]', { id: receipt.id })}
						download
						use:pressable
						class={row}
						aria-label={m.receipts_download_aria({ name: shownText(receipt) })}
					>
						<ReceiptFace {receipt} />
						<Icon name="download" class="ml-auto h-4 w-4 shrink-0 text-zinc-500" />
					</a>
				{/if}
				<IconButton
					tone="danger"
					class="shrink-0 !text-zinc-500 hover:!text-rose-700"
					label={m.receipts_delete_aria({ name: receipt.fileName })}
					onclick={() => (deleting = receipt)}
				>
					<Icon name="delete" />
				</IconButton>
			</li>
		{/each}
	</ul>
{/if}

{#if previewed || deleting}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div use:portal onkeydown={handleDialogKey}>
		{#if previewed}
			<Modal open title={previewed.fileName} onClose={() => (previewed = null)}>
				<div class="max-h-[65vh] overflow-auto rounded-lg" data-testid="receipt-frame">
					<button
						type="button"
						class="block w-full rounded-lg focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none focus-visible:ring-inset {zoom
							? 'cursor-zoom-out'
							: 'cursor-zoom-in'}"
						aria-label={zoom ? m.receipts_zoom_out() : m.receipts_zoom_in()}
						onclick={toggleZoom}
					>
						<img
							src={resolve('/receipts/[id]', { id: previewed.id })}
							alt={previewed.fileName}
							class="mx-auto block {zoom ? `max-w-none ${zoom}` : 'max-h-[65vh] max-w-full'}"
						/>
					</button>
				</div>
				<div class="mt-4 flex justify-end">
					<a
						href={resolve('/receipts/[id]', { id: previewed.id })}
						download
						class="{receiptButton} border border-zinc-300 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
					>
						<Icon name="download" />
						{m.receipts_download()}
					</a>
				</div>
			</Modal>
		{:else if deleting}
			<ConfirmDialog
				open
				title={m.receipts_delete_title()}
				description={m.imports_delete_confirm_irreversible()}
				confirmLabel={m.common_delete()}
				tone="danger"
				phase={deletePhase}
				error={{ message: deleteError, actionLabel: m.common_retry(), onAction: confirmDelete }}
				onConfirm={confirmDelete}
				onClose={closeDelete}
			>
				<div class="flex items-center gap-3 rounded-xl bg-zinc-50 px-3 py-2 text-left">
					<ReceiptFace receipt={deleting} />
				</div>
			</ConfirmDialog>
		{/if}
	</div>
{/if}
