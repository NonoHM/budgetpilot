<script lang="ts" module>
	/**
	 * Files refused once this page was left, said when it is opened again, also when the answer comes
	 * after that. The browser alone writes it.
	 */
	let late = $state<string[]>([]);
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { resolve } from '$app/paths';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ReceiptAdd from '$lib/components/receipts/ReceiptAdd.svelte';
	import ReceiptRows from '$lib/components/receipts/ReceiptRows.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import * as m from '$lib/paraglide/messages';
	import { cardBase, pageShell, pageTitle, sectionTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let mainEl = $state<HTMLElement | null>(null);
	let headingEl = $state<HTMLElement | null>(null);
	// Said once.
	onDestroy(() => (late = []));

	// Whole, not `?/keep`: files still on their way go on being sent from the next page.
	const action = (name: string) => `${resolve('/receipts')}?/${name}`;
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

		{#if late.length > 0}
			<AlertBanner variant="error" onDismiss={() => (late = [])}>
				{#each late as line, index (index)}
					<span class="block wrap-anywhere">{line}</span>
				{/each}
			</AlertBanner>
		{/if}

		<ReceiptAdd
			action={action('keep')}
			maxBytes={data.receiptMaxBytes}
			dropArea={mainEl}
			roomy
			onLateRefusal={(line) => late.push(line)}
		/>

		{#if data.waiting.total === 0}
			{#snippet emptyIcon()}
				<Icon name="receipts" class="h-5 w-5 text-zinc-400" />
			{/snippet}
			<EmptyState
				icon={emptyIcon}
				title={m.receipts_empty_title()}
				description={m.receipts_empty_description()}
			/>
		{:else}
			<section aria-labelledby="receipts-waiting">
				<div class="flex items-center">
					<h2 id="receipts-waiting" class={sectionTitle}>
						{m.receipts_waiting_heading({ count: data.waiting.total })}
					</h2>
					<InfoTip text={m.receipts_waiting_info()} />
					<TapLink class="ml-auto" href={resolve('/transactions')}>
						{m.receipts_restore_view()}
					</TapLink>
				</div>
				<div class="{cardBase} mt-2 px-4 py-2" data-testid="receipts-waiting">
					<ReceiptRows
						receipts={data.waiting.receipts}
						deleteAction={action('delete')}
						onDeleted={() => headingEl?.focus()}
					/>
				</div>
				{#if data.waiting.total > data.waiting.receipts.length}
					<div class="mt-3 flex justify-center">
						<Button
							href="?show={data.next}"
							variant="secondary"
							data-sveltekit-noscroll
							data-sveltekit-replacestate
							data-sveltekit-keepfocus
						>
							{m.receipts_show_more()}
						</Button>
					</div>
				{/if}
			</section>
		{/if}
	</section>
</main>
