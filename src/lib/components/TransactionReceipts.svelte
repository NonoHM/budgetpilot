<script lang="ts">
	import { tick } from 'svelte';
	import { applyAction, deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { RECEIPT_FORMATS, isPreviewable } from '$lib/domain/receipts/file';
	import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
	import { receiptRefusalLabel } from '$lib/i18n/receiptLabel';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { portal } from '$lib/portal';
	import type { ReceiptItem } from '$lib/server/receipts/service';
	import AlertBanner from './AlertBanner.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import Modal from './Modal.svelte';
	import Icon from './ui/Icon.svelte';
	import IconButton from './ui/IconButton.svelte';
	import InfoTip from './ui/InfoTip.svelte';
	import Spinner from './ui/Spinner.svelte';

	/**
	 * The receipts of one transaction (#1459), the same component in the desktop panel and the phone's
	 * sheet. A file is attached as soon as it is chosen: there is nothing to confirm about it, and
	 * deleting it is one press away. The answers are applied by hand, never through `update()`, which
	 * would move the focus and take what is being typed in the form above with it.
	 */
	let {
		transactionId,
		receipts,
		maxBytes,
		attachAction,
		deleteAction
	}: {
		transactionId: string;
		receipts: ReceiptItem[];
		maxBytes: number;
		attachAction: string;
		deleteAction: string;
	} = $props();

	const uid = $props.id();
	const ALL_TYPES = Object.values(RECEIPT_FORMATS)
		.flatMap(({ mediaType, extension }) => [mediaType, `.${extension}`])
		.join(',');
	// Without HEIC an iPhone hands over a JPEG, which every browser can show. The server takes both.
	const PHONE_TYPES = 'image/jpeg,image/png,image/webp,application/pdf';

	let sending = $state(0);
	let error = $state<string | null>(null);
	let dragging = $state(false);
	let previewed = $state<ReceiptItem | null>(null);
	let deleting = $state<ReceiptItem | null>(null);
	let deletePhase = $state<'idle' | 'busy' | 'error'>('idle');
	let deleteError = $state('');
	let sectionEl = $state<HTMLElement | null>(null);

	const maxMegabytes = $derived(maxBytes / 1_000_000);
	const full = $derived(receipts.length + sending >= MAX_RECEIPTS_PER_TRANSACTION);

	const sizeLabel = (bytes: number) => {
		const [value, unit] =
			bytes < 1_000_000 ? [Math.max(1, bytes / 1000), 'kilobyte'] : [bytes / 1_000_000, 'megabyte'];
		return new Intl.NumberFormat(getLocale(), {
			style: 'unit',
			unit,
			maximumFractionDigits: unit === 'megabyte' ? 1 : 0
		}).format(value);
	};

	/** What a row shows, so its accessible name holds the visible text (WCAG 2.5.3, Label in Name). */
	const shownText = (receipt: ReceiptItem) => `${receipt.fileName} ${sizeLabel(receipt.sizeBytes)}`;

	/** Null when the action succeeded, else what to say. A sign-in that ended is followed. */
	async function post(action: string, body: FormData, failed: string): Promise<string | null> {
		try {
			const response = await fetch(action, {
				method: 'POST',
				body,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await response.text());
			if (result.type === 'success') return null;
			if (result.type === 'redirect') await applyAction(result);
			const said = result.type === 'failure' ? result.data?.receiptError : undefined;
			return typeof said === 'string' ? said : failed;
		} catch {
			return failed;
		}
	}

	/** One after the other: each has its own answer, and the first refusal is the one shown. */
	async function attach(files: Iterable<File> | null | undefined) {
		const chosen = [...(files ?? [])];
		if (chosen.length === 0) return;
		// Read once: another transaction may be on screen before the last file is sent.
		const target = transactionId;
		const action = attachAction;
		error = null;
		sending += chosen.length;
		for (const file of chosen) {
			let refusal: string | null;
			if (file.size > maxBytes) {
				refusal = receiptRefusalLabel('too-large', maxMegabytes);
			} else {
				const body = new FormData();
				body.set('transactionId', target);
				body.set('receipt', file);
				refusal = await post(action, body, m.receipts_error_failed());
			}
			error ??= refusal;
			if (refusal === null) await invalidateAll();
			sending -= 1;
		}
	}

	function choose(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		// Emptied, so choosing the same file again after a refusal is heard.
		input.value = '';
		void attach(files);
	}

	async function confirmDelete() {
		if (!deleting) return;
		deletePhase = 'busy';
		const body = new FormData();
		body.set('receiptId', deleting.id);
		const refusal = await post(deleteAction, body, m.receipts_error_delete_failed());
		await invalidateAll();
		if (refusal !== null) {
			deleteError = refusal;
			deletePhase = 'error';
			return;
		}
		closeDelete();
		await tick();
		// The row that opened the dialog is gone, so the focus goes to the section it was in.
		sectionEl?.focus();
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

	const addButton =
		'flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold text-zinc-900 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-900';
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
		<span class="-my-3 -mr-2"><InfoTip text={m.receipts_info({ max: maxMegabytes })} /></span>
	</div>

	{#if receipts.length > 0}
		<ul class="mt-1 divide-y divide-zinc-100">
			{#each receipts as receipt (receipt.id)}
				<li class="flex items-center gap-1 py-1">
					{#if !receipt.available}
						<span class="flex min-h-11 min-w-0 flex-1 items-center gap-3">
							{@render thumbnail(receipt)}
							{@render caption(receipt)}
						</span>
					{:else if isPreviewable(receipt.format)}
						<button
							type="button"
							class="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
							aria-label={m.receipts_open_aria({ name: shownText(receipt) })}
							onclick={() => (previewed = receipt)}
						>
							{@render thumbnail(receipt)}
							{@render caption(receipt)}
						</button>
					{:else}
						<a
							href={resolve('/receipts/[id]', { id: receipt.id })}
							download
							class="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
							aria-label={m.receipts_download_aria({ name: shownText(receipt) })}
						>
							{@render thumbnail(receipt)}
							{@render caption(receipt)}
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

	{#if sending > 0}
		<p class="flex min-h-11 items-center gap-2 text-sm text-zinc-500" role="status">
			<Spinner />
			{m.receipts_adding()}
		</p>
	{/if}

	{#if error}
		<AlertBanner variant="error" size="sm" class="mt-2">{error}</AlertBanner>
	{/if}

	{#if !full}
		<label
			class="{addButton} mt-2 hidden border border-dashed text-zinc-700 lg:flex {dragging
				? 'border-zinc-900 bg-zinc-100'
				: 'border-zinc-300 hover:bg-zinc-50'}"
			ondragover={(event) => {
				event.preventDefault();
				dragging = true;
			}}
			ondragleave={() => (dragging = false)}
			ondrop={(event) => {
				event.preventDefault();
				dragging = false;
				void attach(event.dataTransfer?.files);
			}}
		>
			<Icon name="paperclip" />
			<span>
				{m.receipts_add()}
				<span class="font-normal text-zinc-500">{m.receipts_drop_hint()}</span>
			</span>
			<input type="file" class="sr-only" accept={ALL_TYPES} multiple onchange={choose} />
		</label>

		<div class="mt-2 grid grid-cols-2 gap-2 lg:hidden">
			<label class="{addButton} border border-zinc-300">
				<Icon name="camera" />
				{m.receipts_take_photo()}
				<input
					type="file"
					class="sr-only"
					accept="image/*"
					capture="environment"
					onchange={choose}
				/>
			</label>
			<label class="{addButton} border border-zinc-300">
				<Icon name="paperclip" />
				{m.receipts_choose_file()}
				<input type="file" class="sr-only" accept={PHONE_TYPES} multiple onchange={choose} />
			</label>
		</div>
	{/if}
</section>

{#if previewed || deleting}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div use:portal onkeydown={handleDialogKey}>
		{#if previewed}
			<Modal open title={previewed.fileName} onClose={() => (previewed = null)}>
				<img
					src={resolve('/receipts/[id]', { id: previewed.id })}
					alt={previewed.fileName}
					class="mx-auto max-h-[65vh] max-w-full rounded-lg"
				/>
				<div class="mt-4 flex justify-end">
					<a
						href={resolve('/receipts/[id]', { id: previewed.id })}
						download
						class="{addButton} border border-zinc-300 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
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
				description={deleting.fileName}
				confirmLabel={m.common_delete()}
				tone="danger"
				phase={deletePhase}
				error={{ message: deleteError, actionLabel: m.common_retry(), onAction: confirmDelete }}
				onConfirm={confirmDelete}
				onClose={closeDelete}
			/>
		{/if}
	</div>
{/if}

{#snippet thumbnail(receipt: ReceiptItem)}
	<span
		class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-100 text-zinc-500"
	>
		{#if receipt.available && isPreviewable(receipt.format)}
			<img
				src={resolve('/receipts/[id]', { id: receipt.id })}
				alt=""
				loading="lazy"
				class="h-full w-full object-cover"
			/>
		{:else}
			<Icon name={receipt.format === 'pdf' ? 'document' : 'image'} />
		{/if}
	</span>
{/snippet}

{#snippet caption(receipt: ReceiptItem)}
	<span class="min-w-0">
		<span class="block truncate text-sm text-zinc-900" title={receipt.fileName}>
			{receipt.fileName}
		</span>
		<span class="block text-xs text-zinc-500">
			{receipt.available ? sizeLabel(receipt.sizeBytes) : m.receipts_file_missing()}
		</span>
	</span>
{/snippet}
