<script lang="ts">
	import { onDestroy } from 'svelte';
	import { on } from 'svelte/events';
	import { invalidateAll } from '$app/navigation';
	import { readBrowserCookie } from '$lib/domain/browserCookie';
	import { RECEIPT_FORMATS } from '$lib/domain/receipts/file';
	import { PHOTO_WEIGHT_COOKIE, makesPhotosLighter } from '$lib/domain/receipts/photoFormats';
	import { receiptRefusalLabel } from '$lib/i18n/receiptLabel';
	import * as m from '$lib/paraglide/messages';
	import { pressable } from '$lib/press';
	import { lighterPhoto } from '$lib/receipts/photo';
	import { postReceipt } from '$lib/receipts/post';
	import Icon from '../ui/Icon.svelte';
	import Spinner from '../ui/Spinner.svelte';
	import BannerLines from '$lib/components/ui/BannerLines.svelte';
	import { receiptButton, receiptPress } from './receiptStyles';

	/**
	 * The way in for a receipt, on a transaction (#1459) or waiting for one (#1759). A file is sent as
	 * soon as it is chosen: there is nothing to confirm about it, and deleting it is one press away.
	 */
	let {
		action,
		fields = {},
		held = 0,
		limit = Infinity,
		maxBytes,
		dropArea,
		roomy = false,
		onAdded,
		onLateRefusal
	}: {
		action: string;
		/** Sent beside each file. */
		fields?: Record<string, string>;
		/** How many are already there, against `limit`. */
		held?: number;
		limit?: number;
		maxBytes: number;
		/** Where a file can be dropped: a shortcut for the inputs below, which a keyboard reaches. */
		dropArea: HTMLElement | null;
		/** The main thing on its page, rather than a line in a panel. */
		roomy?: boolean;
		/** All of a choice is sent and some of it got in, with this still on screen. */
		onAdded?: () => void;
		/** A file refused once this left the screen, for the page to say. */
		onLateRefusal: (line: string) => void;
	} = $props();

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

	const maxMegabytes = $derived(maxBytes / 1_000_000);
	const full = $derived(held + sending >= limit);

	/** One after the other: each has its own answer. */
	async function attach(files: Iterable<File> | null | undefined) {
		const chosen = [...(files ?? [])];
		if (chosen.length === 0) return;
		// Read once: another transaction may be on screen before the last file is sent.
		const target = { action, fields: Object.entries(fields) };
		if (sending === 0) {
			refusals = [];
			added = 0;
		}
		if (full) {
			const reason = m.receipts_error_too_many({ max: limit });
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
				for (const [name, value] of target.fields) body.set(name, value);
				body.set('receipt', file);
				({ refusal } = await postReceipt(target.action, body, m.receipts_error_failed()));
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
		if (sending === 0 && added > 0 && !gone) onAdded?.();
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

	$effect(() => {
		if (!dropArea) return;
		const off = [
			on(dropArea, 'dragover', (event) => (dragging = !full && holdsFiles(event))),
			on(dropArea, 'dragleave', () => (dragging = false)),
			on(dropArea, 'drop', (event) => {
				dragging = false;
				void attach(event.dataTransfer?.files);
			})
		];
		return () => off.forEach((remove) => remove());
	});
</script>

<svelte:window ondragover={keepPage} ondrop={keepPage} />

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

<BannerLines bind:lines={refusals} size="sm" class="mt-2" />

{#if !full}
	<label
		use:pressable
		class="{receiptButton} {receiptPress} hidden border border-dashed text-zinc-700 lg:flex {roomy
			? 'min-h-24'
			: 'mt-2'} {dragging
			? 'border-zinc-900 bg-zinc-100'
			: 'border-zinc-300 bg-white hover:bg-zinc-50'}"
	>
		<Icon name="paperclip" />
		<span>
			{m.receipts_add()}
			<span class="font-normal text-zinc-500">{m.receipts_drop_hint()}</span>
		</span>
		<input type="file" class="sr-only" accept={ALL_TYPES} multiple onchange={choose} />
	</label>

	<div class="{roomy ? '' : 'mt-2'} grid grid-cols-2 gap-2 lg:hidden">
		<label
			use:pressable
			class="{receiptButton} {receiptPress} {roomy
				? 'min-h-14'
				: ''} border border-zinc-300 bg-white hover:bg-zinc-50"
		>
			<Icon name="camera" />
			{m.receipts_take_photo()}
			<input type="file" class="sr-only" accept="image/*" capture="environment" onchange={choose} />
		</label>
		<label
			use:pressable
			class="{receiptButton} {receiptPress} {roomy
				? 'min-h-14'
				: ''} border border-zinc-300 bg-white hover:bg-zinc-50"
		>
			<Icon name="paperclip" />
			{m.receipts_choose_file()}
			<input type="file" class="sr-only" accept={PHONE_TYPES} multiple onchange={choose} />
		</label>
	</div>
{:else if held >= limit}
	<p class="mt-2 text-sm text-zinc-500">
		{m.receipts_error_too_many({ max: limit })}
	</p>
{/if}
