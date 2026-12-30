<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { applyAction, deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { RECEIPT_FORMATS, isPreviewable } from '$lib/domain/receipts/file';
	import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
	import { readBrowserCookie } from '$lib/domain/browserCookie';
	import { PHOTO_WEIGHT_COOKIE, makesPhotosLighter } from '$lib/domain/receipts/photoFormats';
	import { receiptRefusalLabel } from '$lib/i18n/receiptLabel';
	import * as m from '$lib/paraglide/messages';
	import { fileSizeText } from '$lib/i18n/fileSize';
	import { getLocale } from '$lib/paraglide/runtime';
	import { portal } from '$lib/portal';
	import { pressable } from '$lib/press';
	import { lighterPhoto } from '$lib/receipts/photo';
	import type { ReceiptItem } from '$lib/server/receipts/service';
	import { pressSurface, pressTransition, transitionHover } from '$lib/styles';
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
		deleteAction,
		onLateRefusal
	}: {
		transactionId: string;
		receipts: ReceiptItem[];
		maxBytes: number;
		attachAction: string;
		deleteAction: string;
		/** A file refused after its panel was closed, for the page to say. */
		onLateRefusal: (line: string) => void;
	} = $props();

	const uid = $props.id();
	const ALL_TYPES = Object.values(RECEIPT_FORMATS)
		.flatMap(({ mediaType, extension }) => [mediaType, `.${extension}`])
		.join(',');
	// Without HEIC an iPhone hands over a JPEG, which every browser can show. The server takes both.
	const PHONE_TYPES = 'image/jpeg,image/png,image/webp,application/pdf';

	let sending = $state(0);
	let added = $state(0);
	/** One line for each file refused, with its name. */
	let refusals = $state<string[]>([]);
	let gone = false;
	onDestroy(() => (gone = true));
	let dragging = $state(false);
	let previewed = $state<ReceiptItem | null>(null);
	/** The class that enlarges the photo on screen, or none when it is shown whole. */
	let zoom = $state('');
	let deleting = $state<ReceiptItem | null>(null);
	let deletePhase = $state<'idle' | 'busy' | 'error'>('idle');
	let deleteError = $state('');
	let sectionEl = $state<HTMLElement | null>(null);

	const maxMegabytes = $derived(maxBytes / 1_000_000);
	const full = $derived(receipts.length + sending >= MAX_RECEIPTS_PER_TRANSACTION);

	const sizeLabel = (bytes: number) => fileSizeText(bytes, getLocale());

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

	/** One after the other: each has its own answer. */
	async function attach(files: Iterable<File> | null | undefined) {
		const chosen = [...(files ?? [])];
		if (chosen.length === 0) return;
		// Read once: another transaction may be on screen before the last file is sent.
		const target = transactionId;
		const action = attachAction;
		if (sending === 0) {
			refusals = [];
			added = 0;
		}
		if (full) {
			const reason = m.receipts_error_too_many({ max: MAX_RECEIPTS_PER_TRANSACTION });
			refusals.push(...chosen.map(({ name }) => m.receipts_refused_line({ name, reason })));
			return;
		}
		sending += chosen.length;
		const lighter = makesPhotosLighter(readBrowserCookie(document.cookie, PHOTO_WEIGHT_COOKIE));
		for (const original of chosen) {
			let refusal: string | null;
			// Before the limit: a photo over it may well be under once lighter.
			const file = lighter ? await lighterPhoto(original) : original;
			if (file.size > maxBytes) {
				refusal = receiptRefusalLabel('too-large', maxMegabytes);
			} else {
				const body = new FormData();
				body.set('transactionId', target);
				body.set('receipt', file);
				refusal = await post(action, body, m.receipts_error_failed());
			}
			if (refusal === null) {
				added += 1;
				await invalidateAll();
			} else {
				const line = m.receipts_refused_line({ name: file.name, reason: refusal });
				if (gone) onLateRefusal(line);
				else refusals.push(line);
			}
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

	const holdsFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

	/** A file dropped beside its target would open in place of the page. */
	function keepPage(event: DragEvent) {
		if (holdsFiles(event)) event.preventDefault();
	}

	function dropOnSection(event: DragEvent) {
		dragging = false;
		void attach(event.dataTransfer?.files);
	}

	function open(receipt: ReceiptItem) {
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
	const press = `${transitionHover} ${pressTransition} ${pressSurface}`;
	const row = `-mx-1 flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-1 text-left hover:bg-zinc-50 ${press} focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none`;
</script>

<svelte:window ondragover={keepPage} ondrop={keepPage} />

<!-- A drop is a shortcut for the file input below, which is the way in for a keyboard. -->
<section
	bind:this={sectionEl}
	tabindex="-1"
	aria-labelledby="receipts-{uid}"
	class="rounded-xl border border-zinc-200 p-3 focus:outline-none"
	data-testid="receipts"
	ondragover={(event) => (dragging = !full && holdsFiles(event))}
	ondragleave={() => (dragging = false)}
	ondrop={dropOnSection}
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
							use:pressable
							class={row}
							aria-label={m.receipts_open_aria({ name: shownText(receipt) })}
							onclick={() => open(receipt)}
						>
							{@render thumbnail(receipt)}
							{@render caption(receipt)}
						</button>
					{:else}
						<a
							href={resolve('/receipts/[id]', { id: receipt.id })}
							download
							use:pressable
							class={row}
							aria-label={m.receipts_download_aria({ name: shownText(receipt) })}
						>
							{@render thumbnail(receipt)}
							{@render caption(receipt)}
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

	<!-- Always there, so what is written in it is read out; the row that appears shows it to the eye. -->
	<div role="status">
		{#if sending > 0}
			<p class="flex min-h-11 items-center gap-2 text-sm text-zinc-500">
				<Spinner />
				{m.receipts_adding()}
			</p>
		{:else if added > 0}
			<span class="sr-only">
				{added === 1 ? m.receipts_added_one() : m.receipts_added_many({ count: added })}
			</span>
		{/if}
	</div>

	{#if refusals.length > 0}
		<AlertBanner variant="error" size="sm" class="mt-2" onDismiss={() => (refusals = [])}>
			{#each refusals as line, index (index)}
				<span class="block wrap-anywhere">{line}</span>
			{/each}
		</AlertBanner>
	{/if}

	{#if !full}
		<label
			use:pressable
			class="{addButton} {press} mt-2 hidden border border-dashed text-zinc-700 lg:flex {dragging
				? 'border-zinc-900 bg-zinc-100'
				: 'border-zinc-300 hover:bg-zinc-50'}"
		>
			<Icon name="paperclip" />
			<span>
				{m.receipts_add()}
				<span class="font-normal text-zinc-500">{m.receipts_drop_hint()}</span>
			</span>
			<input type="file" class="sr-only" accept={ALL_TYPES} multiple onchange={choose} />
		</label>

		<div class="mt-2 grid grid-cols-2 gap-2 lg:hidden">
			<label use:pressable class="{addButton} {press} border border-zinc-300 hover:bg-zinc-50">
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
			<label use:pressable class="{addButton} {press} border border-zinc-300 hover:bg-zinc-50">
				<Icon name="paperclip" />
				{m.receipts_choose_file()}
				<input type="file" class="sr-only" accept={PHONE_TYPES} multiple onchange={choose} />
			</label>
		</div>
	{:else if receipts.length >= MAX_RECEIPTS_PER_TRANSACTION}
		<p class="mt-2 text-sm text-zinc-500">
			{m.receipts_error_too_many({ max: MAX_RECEIPTS_PER_TRANSACTION })}
		</p>
	{/if}
</section>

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
				description={m.imports_delete_confirm_irreversible()}
				confirmLabel={m.common_delete()}
				tone="danger"
				phase={deletePhase}
				error={{ message: deleteError, actionLabel: m.common_retry(), onAction: confirmDelete }}
				onConfirm={confirmDelete}
				onClose={closeDelete}
			>
				<div class="flex items-center gap-3 rounded-xl bg-zinc-50 px-3 py-2 text-left">
					{@render thumbnail(deleting)}
					{@render caption(deleting)}
				</div>
			</ConfirmDialog>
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
