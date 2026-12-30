<script lang="ts">
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { readBackupArchive, type BackupArchive } from '$lib/domain/receipts/archive';
	import * as m from '$lib/paraglide/messages';
	import type { MissingReceipts } from '$lib/server/receipts/service';
	import AlertBanner from './AlertBanner.svelte';
	import InfoTip from './ui/InfoTip.svelte';
	import Spinner from './ui/Spinner.svelte';
	import TapLink from './ui/TapLink.svelte';

	/**
	 * The second half of a restore (#1459): the receipts of the archive, sent one by one once the data
	 * is back. It can stop at any point, a closed tab included, and is finished by choosing the same
	 * backup again, so this stays on screen for as long as a receipt has no file.
	 */
	let {
		missing,
		action
	}: {
		missing: MissingReceipts;
		action: string;
	} = $props();

	let progress = $state<{ done: number; total: number } | null>(null);
	let outcomes = $state<{ variant: 'success' | 'error'; text: string }[]>([]);

	export async function send(archive: BackupArchive) {
		if (progress || missing.sizes.length === 0) return;
		// By size alone: which row a file belongs to is the server's to say, from its bytes.
		const wanted = new Set(missing.sizes);
		const files = archive.receipts.filter(({ size }) => wanted.has(size));
		const before = missing.sizes.length;
		let stopped: string | null = null;
		let damaged = 0;
		outcomes = [];
		progress = { done: 0, total: files.length };
		for (const file of files) {
			const answer = await sendOne(file.read);
			if (answer.stop) {
				stopped = answer.stop;
				break;
			}
			if (answer.damaged) damaged += 1;
			progress.done += 1;
		}
		await invalidateAll();
		progress = null;
		const restored = before - missing.sizes.length;
		if (restored > 0) {
			const text =
				restored === 1
					? m.receipts_restore_done_one({ count: 1 })
					: m.receipts_restore_done_many({ count: restored });
			outcomes.push({ variant: 'success', text });
		}
		if (damaged > 0) {
			const text =
				damaged === 1
					? m.receipts_restore_damaged_one({ count: 1 })
					: m.receipts_restore_damaged_many({ count: damaged });
			outcomes.push({ variant: 'error', text });
		}
		if (stopped) outcomes.push({ variant: 'error', text: stopped });
		if (outcomes.length === 0) {
			outcomes.push({ variant: 'error', text: m.receipts_restore_none() });
		}
	}

	/** `stop` says why there is no point in sending more; `damaged`, that this one file was refused. */
	async function sendOne(read: () => Promise<Blob>): Promise<{ stop?: string; damaged?: boolean }> {
		const file = await read().catch(() => null);
		if (!file) return { damaged: true };
		try {
			const body = new FormData();
			body.set('receipt', file, 'receipt');
			const response = await fetch(action, {
				method: 'POST',
				body,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await response.text());
			if (result.type === 'success') return {};
			if (result.type !== 'failure') return { stop: m.receipts_restore_stopped() };
			const reason = result.data?.returnReason;
			if (reason === 'full') return { stop: m.receipts_error_full() };
			if (reason === 'busy') return { stop: m.receipts_error_busy() };
			if (reason === 'storage') return { stop: m.receipts_restore_stopped() };
			// One file refused is one file: the others still have a place to go.
			return { damaged: reason !== 'unexpected' };
		} catch {
			return { stop: m.receipts_restore_stopped() };
		}
	}

	async function choose(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		const archive = await readBackupArchive(file);
		input.value = '';
		if (archive) await send(archive);
		else outcomes = [{ variant: 'error', text: m.receipts_restore_unreadable() }];
	}
</script>

{#if progress}
	<p class="mt-3 flex min-h-11 items-center gap-2 text-sm text-zinc-600" role="status">
		<Spinner />
		{m.receipts_restore_progress(progress)}
	</p>
{:else}
	{#each outcomes as { variant, text } (text)}
		<AlertBanner {variant} class="mt-3">{text}</AlertBanner>
	{/each}
	{#if missing.sizes.length > 0}
		<div
			class="mt-3 flex flex-wrap items-center gap-x-3 rounded-xl border border-zinc-200 px-4 pt-1.5 pb-3 lg:pb-1.5"
			data-testid="receipts-missing"
		>
			<p class="flex items-center text-sm text-zinc-900">
				{missing.sizes.length === 1
					? m.receipts_restore_waiting_one({ count: 1 })
					: m.receipts_restore_waiting_many({ count: missing.sizes.length })}
				<InfoTip text={m.receipts_restore_info()} />
			</p>
			<!-- None of them on a transaction: they are all waiting for one. -->
			{#if missing.transactionIds.length > 0}
				<TapLink
					class="mr-auto"
					href={resolve(
						`/transactions?ids=${encodeURIComponent(missing.transactionIds.join(','))}` as `/transactions?${string}`
					)}
				>
					{m.receipts_restore_view()}
				</TapLink>
			{:else}
				<TapLink class="mr-auto" href={resolve('/receipts')}>{m.receipts_view()}</TapLink>
			{/if}
			<label
				class="inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-900 lg:min-h-9"
			>
				{m.receipts_restore_cta()}
				<input type="file" class="sr-only" accept=".zip,application/zip" onchange={choose} />
			</label>
		</div>
	{/if}
{/if}
