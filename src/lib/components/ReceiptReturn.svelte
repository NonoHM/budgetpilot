<script lang="ts">
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { readBackupArchive, type BackupArchive } from '$lib/domain/receipts/archive';
	import * as m from '$lib/paraglide/messages';
	import AlertBanner from './AlertBanner.svelte';
	import Spinner from './ui/Spinner.svelte';

	/**
	 * The second half of a restore (#1459): the receipts of the archive, sent one by one once the data
	 * is back. It can stop at any point, a closed tab included, and is finished by choosing the same
	 * backup again, so this stays on screen for as long as a receipt has no file.
	 */
	let {
		missing,
		action
	}: {
		/** The size of each receipt with no file. */
		missing: number[];
		action: string;
	} = $props();

	let progress = $state<{ done: number; total: number } | null>(null);
	let outcome = $state<{ variant: 'success' | 'error'; text: string } | null>(null);

	export async function send(archive: BackupArchive) {
		if (progress || missing.length === 0) return;
		// By size alone: which row a file belongs to is the server's to say, from its bytes.
		const wanted = new Set(missing);
		const files = archive.receipts.filter(({ size }) => wanted.has(size));
		const before = missing.length;
		let stopped: string | null = null;
		let damaged = false;
		outcome = null;
		progress = { done: 0, total: files.length };
		for (const file of files) {
			const answer = await sendOne(file.read);
			if (answer.stop) {
				stopped = answer.stop;
				break;
			}
			damaged ||= answer.damaged === true;
			progress.done += 1;
		}
		await invalidateAll();
		progress = null;
		const restored = before - missing.length;
		if (stopped) outcome = { variant: 'error', text: stopped };
		else if (restored <= 0) {
			const text = damaged ? m.receipts_error_damaged() : m.receipts_restore_none();
			outcome = { variant: 'error', text };
		} else {
			outcome = {
				variant: 'success',
				text:
					restored === 1
						? m.receipts_restore_done_one({ count: 1 })
						: m.receipts_restore_done_many({ count: restored })
			};
		}
	}

	/** `stop` says why there is no point in sending more; `damaged`, that this one file was refused. */
	async function sendOne(read: () => Promise<Blob>): Promise<{ stop?: string; damaged?: boolean }> {
		try {
			const body = new FormData();
			body.set('receipt', await read(), 'receipt');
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
		else outcome = { variant: 'error', text: m.receipts_restore_unreadable() };
	}
</script>

{#if progress}
	<p class="mt-3 flex min-h-11 items-center gap-2 text-sm text-zinc-600" role="status">
		<Spinner />
		{m.receipts_restore_progress(progress)}
	</p>
{:else}
	{#if outcome}
		<AlertBanner variant={outcome.variant} class="mt-3">{outcome.text}</AlertBanner>
	{/if}
	{#if missing.length > 0}
		<div
			class="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 px-4 py-3.5"
			data-testid="receipts-missing"
		>
			<p class="text-sm text-zinc-900">
				{missing.length === 1
					? m.receipts_restore_waiting_one({ count: 1 })
					: m.receipts_restore_waiting_many({ count: missing.length })}
			</p>
			<label
				class="inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-900 lg:min-h-9"
			>
				{m.receipts_restore_cta()}
				<input type="file" class="sr-only" accept=".zip,application/zip" onchange={choose} />
			</label>
		</div>
	{/if}
{/if}
