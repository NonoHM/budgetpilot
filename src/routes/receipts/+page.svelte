<script lang="ts" module>
	/**
	 * Files refused once this page was left, said when it is opened again, also when the answer comes
	 * after that. The browser alone writes it.
	 */
	let late = $state<string[]>([]);
</script>

<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ReceiptAdd from '$lib/components/receipts/ReceiptAdd.svelte';
	import RefusedFiles from '$lib/components/receipts/RefusedFiles.svelte';
	import ReceiptMatcher from '$lib/components/receipts/ReceiptMatcher.svelte';
	import ReceiptRows from '$lib/components/receipts/ReceiptRows.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import UndoButton from '$lib/components/ui/UndoButton.svelte';
	import { WORTH_SEARCHING } from '$lib/domain/paging';
	import { listParams } from '$lib/navigation/listAddress';
	import { formatCents } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { postReceipt } from '$lib/receipts/post';
	import type { ProposedTransaction } from '$lib/server/receipts/proposals';
	import { cardBase, pageShell, pageTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let mainEl = $state<HTMLElement | null>(null);
	let headingEl = $state<HTMLElement | null>(null);
	let listEl = $state<HTMLElement | null>(null);
	// Said once.
	onDestroy(() => (late = []));

	// Whole, not `?/keep`: files still on their way go on being sent from the next page.
	const onReceipts = (name: string) => `${resolve('/receipts')}?/${name}`;
	const onTransaction = (name: string) => `${resolve('/transactions')}?/${name}`;

	const total = $derived(data.waiting.paging.total);
	const countLine = $derived(m.receipts_waiting_heading({ count: total }));
	const narrowed = $derived(Boolean(page.url.searchParams.get('q')));
	/** Once there, it stays: clearing the field must not take it away. */
	const field = { shown: false };
	const searchable = $derived((field.shown ||= total > WORTH_SEARCHING || narrowed));

	/** The newest come first: what was just added is on the first page, whatever was searched for. */
	function showNewest() {
		if (listParams(page.url).size > 0)
			void goto(resolve('/receipts'), { reset: false, replace: true });
	}

	/** The receipt whose transaction is being chosen. */
	let matching = $state<(typeof data.waiting.receipts)[number] | null>(null);
	let phase = $state<'idle' | 'busy' | 'error'>('idle');
	let linkError = $state('');
	/** What the last press did, until the next one. */
	let outcome = $state<
		{ id: string; transaction: ProposedTransaction } | { failed: string } | null
	>(null);
	let undoing = $state(false);
	let undoError = $state('');
	const linkedTo = ({ label, amountCents, ...denomination }: ProposedTransaction) =>
		`${label} · ${formatCents(amountCents, getLocale(), denomination)}`;

	const send = (name: string, id: string, transactionId: string, failed: string) => {
		const body = new FormData();
		body.set('receiptId', id);
		body.set('transactionId', transactionId);
		return postReceipt(onTransaction(name), body, failed);
	};
	const waits = (id: string) => data.waiting.receipts.some((receipt) => receipt.id === id);

	async function link(transaction: ProposedTransaction) {
		if (!matching) return;
		phase = 'busy';
		const { id } = matching;
		const { refusal, answered } = await send(
			'linkReceipts',
			id,
			transaction.id,
			m.receipts_error_link_failed()
		);
		if (refusal === null) {
			outcome = { id, transaction };
			undoError = '';
		}
		if (answered) await invalidateAll();
		if (refusal !== null && waits(id)) {
			linkError = refusal;
			phase = 'error';
			return;
		}
		// Linked or deleted meanwhile, by another tab: there is nothing left to choose for.
		if (refusal !== null) outcome = { failed: refusal };
		closeMatcher();
		await focusList();
	}

	async function undo(id: string, transaction: ProposedTransaction) {
		undoing = true;
		undoError = '';
		const { refusal, answered } = await send(
			'unlinkReceipt',
			id,
			transaction.id,
			m.receipts_unlink_failed()
		);
		if (answered) await invalidateAll();
		undoing = false;
		// With no answer, « Undo » stays there to press again, unless its banner was closed.
		if (!answered && outcome) return void (undoError = refusal!);
		outcome = refusal === null ? null : { failed: refusal };
		await focusList();
	}

	function closeMatcher() {
		matching = null;
		phase = 'idle';
	}

	/** What had the focus has left: the list is where the next receipt is. */
	async function focusList() {
		await tick();
		(listEl ?? headingEl)?.focus();
	}
</script>

<svelte:head>
	<title>{m.receipts_page_title()}</title>
</svelte:head>

<main class={pageShell} bind:this={mainEl}>
	<section class="mx-auto max-w-2xl space-y-6">
		<div class="flex items-center">
			<h1 bind:this={headingEl} tabindex="-1" class="{pageTitle} focus:outline-none">
				{m.receipts_heading()}
			</h1>
			<InfoTip text={m.receipts_info({ max: data.receiptMaxBytes / 1_000_000 })} />
		</div>

		<RefusedFiles bind:lines={late} />

		<ReceiptAdd
			action={onReceipts('keep')}
			maxBytes={data.receiptMaxBytes}
			dropArea={mainEl}
			roomy
			onAdded={showNewest}
			onLateRefusal={(line) => late.push(line)}
		/>

		{#if outcome}
			{#key outcome}
				{#if 'failed' in outcome}
					<AlertBanner variant="error" onDismiss={() => (outcome = null)}>
						{outcome.failed}
					</AlertBanner>
				{:else}
					{@const { id, transaction } = outcome}
					<AlertBanner
						variant="success"
						autoDismissMs={Infinity}
						onDismiss={() => (outcome = null)}
					>
						<span class="wrap-anywhere">
							{m.receipts_match_done({ transaction: linkedTo(transaction) })}
						</span>
						{#if undoError}<span class="block">{undoError}</span>{/if}
						{#snippet action()}
							<UndoButton busy={undoing} onclick={() => undo(id, transaction)} />
						{/snippet}
					</AlertBanner>
				{/if}
			{/key}
		{/if}

		{#if total === 0 && !narrowed}
			{#snippet emptyIcon()}
				<Icon name="receipts" class="h-5 w-5 text-zinc-400" />
			{/snippet}
			<EmptyState
				icon={emptyIcon}
				title={m.receipts_empty_title()}
				description={m.receipts_empty_description()}
			/>
		{:else}
			<section
				id="receipts-waiting"
				bind:this={listEl}
				tabindex="-1"
				aria-label={countLine}
				class="focus:outline-none"
			>
				<LongList
					paging={data.waiting.paging}
					count={countLine}
					search={searchable ? m.receipts_search() : undefined}
				>
					<div class="{cardBase} px-4 py-2" data-testid="receipts-waiting">
						<ReceiptRows
							receipts={data.waiting.receipts}
							deleteAction={onReceipts('delete')}
							onDeleted={() => headingEl?.focus()}
							dealtWith={outcome && 'id' in outcome ? outcome.id : ''}
						>
							{#snippet action(receipt)}
								<Button
									variant="secondary"
									size="field"
									class="shrink-0"
									disabled={undoing}
									aria-label={m.receipts_match_aria({ name: receipt.fileName })}
									onclick={() =>
										(matching = data.waiting.receipts.find(({ id }) => id === receipt.id)!)}
								>
									{m.receipts_link()}
								</Button>
							{/snippet}
						</ReceiptRows>
					</div>
				</LongList>
			</section>
		{/if}
	</section>
</main>

{#if matching}
	<ReceiptMatcher
		receipt={matching}
		proposeAction={onReceipts('propose')}
		{phase}
		error={linkError}
		onLink={link}
		onClose={closeMatcher}
	/>
{/if}
