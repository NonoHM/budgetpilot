<script lang="ts" module>
	import { fileSizeText } from '$lib/i18n/fileSize';
	import { receiptDay } from '$lib/i18n/receiptLabel';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { ReceiptItem } from '$lib/server/receipts/service';

	/** `addedAt` when no transaction dates the receipt. */
	export type ShownReceipt = ReceiptItem & { addedAt?: Date };

	/** What is written under the name. */
	export function receiptDetail({ available, sizeBytes, addedAt }: ShownReceipt): string {
		const state = available ? fileSizeText(sizeBytes, getLocale()) : m.receipts_file_missing();
		return addedAt ? `${state} · ${m.receipts_added_on({ date: receiptDay(addedAt) })}` : state;
	}
</script>

<script lang="ts">
	import { resolve } from '$app/paths';
	import { isPreviewable } from '$lib/domain/receipts/file';
	import Icon from '../ui/Icon.svelte';

	/** A receipt as a list shows it: its picture, from the top, where the shop is named, and two lines. */
	let { receipt }: { receipt: ShownReceipt } = $props();
</script>

<span
	class="flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-200 bg-zinc-100 text-zinc-500 {receipt.addedAt
		? 'size-14'
		: 'size-10'}"
>
	{#if receipt.available && isPreviewable(receipt.format)}
		<img
			src={resolve('/receipts/[id]', { id: receipt.id })}
			alt=""
			loading="lazy"
			class="h-full w-full object-cover object-top"
		/>
	{:else}
		<Icon name={receipt.format === 'pdf' ? 'document' : 'image'} />
	{/if}
</span>
<span class="min-w-0">
	<span class="block truncate text-sm text-zinc-900" title={receipt.fileName}>
		{receipt.fileName}
	</span>
	<span class="block text-xs text-zinc-500">{receiptDetail(receipt)}</span>
</span>
