<script lang="ts">
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import { KIND_LABEL } from '$lib/components/api/permissionText';
	import Button from '$lib/components/Button.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import { deletionName } from '$lib/domain/apiDeletions';
	import { focusNeighbour } from '$lib/focus';
	import { enhance } from '$lib/forms/enhance';
	import { formatCents } from '$lib/money/display';
	import { rowLeave } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, pageShell, pageTitle, tableHead } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Deletion = PageProps['data']['deletions'][number];

	/** Fewer than this are read at a glance, so nothing is there to search them. */
	const WORTH_SEARCHING = 10;

	const locale = getLocale();
	const dayFormatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
	/** A transaction's day is stored at midnight UTC. */
	const transactionDay = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
	const number = new Intl.NumberFormat(locale);

	const narrowed = $derived(['q', 'kind', 'token'].some((name) => page.url.searchParams.get(name)));
	const waiting = $derived(data.tokens.reduce((sum, { count }) => sum + count, 0));
	/** Once there, it stays: clearing the field must not take it away. */
	const field = { shown: false };
	const searchable = $derived((field.shown ||= waiting > WORTH_SEARCHING || narrowed));
	const total = $derived(data.paging.total);
	const countLine = $derived(
		total === 1
			? m.api_deletions_count_one()
			: m.api_deletions_count_other({ count: number.format(total) })
	);
	const filters = $derived([
		...(data.kinds.length > 1
			? [
					{
						name: 'kind',
						label: m.api_deletions_kind(),
						options: [
							{ value: '', label: m.api_deletions_all_kinds() },
							...data.kinds.map((kind) => ({ value: kind, label: KIND_LABEL[kind]() }))
						]
					}
				]
			: []),
		...(data.tokens.length > 1
			? [
					{
						name: 'token',
						label: m.api_deletions_token(),
						options: [
							{ value: '', label: m.api_deletions_all_tokens() },
							...data.tokens.map(({ tokenId, tokenName }) => ({
								value: tokenId,
								label: tokenName
							}))
						]
					}
				]
			: [])
	]);
	/** The action keeps the filter, so « Keep these » acts on what is shown. */
	const keepAction = $derived(`?${page.url.searchParams}&/keep`);

	const nameOf = ({ kind, label }: Deletion) => deletionName(kind, label, locale);
	const transactionLine = ({ transaction }: Deletion) =>
		transaction &&
		m.api_deletion_transaction({
			day: transactionDay.format(transaction.date),
			amount: formatCents(transaction.amountCents, locale, transaction)
		});

	let keeping = $state<string | null>(null);
	const keep = ({ submitter }: { submitter: HTMLElement | null }) => {
		const refocus = focusNeighbour(submitter?.closest('[data-row]'));
		keeping = submitter?.getAttribute('value') ?? null;
		return async ({ update }: { update: () => Promise<void> }) => {
			const held = document.activeElement;
			try {
				await update();
			} finally {
				keeping = null;
				await tick();
				refocus(held);
			}
		};
	};
</script>

<svelte:head>
	<title>{m.api_deletions_page_title()}</title>
</svelte:head>

{#snippet keepButton(deletion: Deletion)}
	<Button
		type="submit"
		name="id"
		value={deletion.id}
		variant="secondary"
		size="sm"
		class="min-h-11 shrink-0 lg:min-h-0"
		aria-label={m.api_keep_aria({ name: nameOf(deletion) })}
	>
		{m.api_keep()}
	</Button>
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-5xl space-y-4">
		<PageTrail of="/settings/api/deletions" />
		<div class="flex items-center gap-1">
			<h1 class={pageTitle}>{m.api_deletions_title()}</h1>
			<InfoTip text={m.api_deletions_info()} />
		</div>
		{#if form?.keepError}<AlertBanner variant="error">{form.keepError}</AlertBanner>{/if}

		{#if waiting === 0}
			<EmptyState title={m.api_deletions_none()}>
				{#snippet icon()}<Icon name="delete" class="h-5 w-5 text-zinc-500" />{/snippet}
			</EmptyState>
		{:else}
			<form method="POST" action={keepAction} id="keep-deletions" use:enhance={keep}></form>
			<LongList
				paging={data.paging}
				count={countLine}
				search={searchable ? m.api_deletions_search() : undefined}
				{filters}
			>
				{#snippet actions()}
					{#if total > 1}
						<Button
							type="submit"
							form="keep-deletions"
							variant="secondary"
							size="sm"
							class="min-h-11 lg:min-h-0"
						>
							{narrowed ? m.api_keep_found({ count: number.format(total) }) : m.api_keep_all()}
						</Button>
					{/if}
				{/snippet}
				<form method="POST" action={keepAction} use:enhance={keep}>
					<ul class="{cardBase} divide-y divide-zinc-100 lg:hidden">
						{#each data.deletions as deletion (deletion.id)}
							{@const transaction = transactionLine(deletion)}
							<li
								data-row
								out:rowLeave={{ dealtWith: keeping === deletion.id }}
								class="flex items-center gap-3 px-5 py-3"
							>
								<div class="min-w-0 flex-1">
									<p class="text-sm font-medium break-words text-zinc-900">{nameOf(deletion)}</p>
									{#if transaction}
										<p class="mt-0.5 text-xs text-zinc-700 tabular-nums">{transaction}</p>
									{/if}
									<p class="mt-0.5 text-xs text-zinc-500 tabular-nums">
										{m.api_deletion_line({
											kind: KIND_LABEL[deletion.kind](),
											day: dayFormatter.format(deletion.dueAt)
										})}
									</p>
									{#if data.tokens.length > 1}
										<p class="mt-0.5 text-xs break-words text-zinc-500">
											{m.api_deletions_by({ token: deletion.tokenName })}
										</p>
									{/if}
								</div>
								{@render keepButton(deletion)}
							</li>
						{/each}
					</ul>
					<div class="{cardBase} hidden overflow-x-auto lg:block">
						<table class="w-full text-left text-sm">
							<thead class={tableHead}>
								<tr>
									<th class="px-4 py-2.5">{m.api_deletions_name()}</th>
									<th class="px-4 py-2.5">{m.api_deletions_kind()}</th>
									<th class="px-4 py-2.5">{m.api_deletions_token()}</th>
									<th class="px-4 py-2.5">{m.api_deletions_from()}</th>
									<th class="px-4 py-2.5"><span class="sr-only">{m.api_keep()}</span></th>
								</tr>
							</thead>
							<tbody>
								{#each data.deletions as deletion (deletion.id)}
									{@const transaction = transactionLine(deletion)}
									<tr
										data-row
										out:rowLeave={{ dealtWith: keeping === deletion.id }}
										class="border-b border-zinc-100 last:border-0"
									>
										<td class="px-4 py-2">
											<span class="block font-medium break-words text-zinc-900">
												{nameOf(deletion)}
											</span>
											{#if transaction}
												<span class="mt-0.5 block text-xs text-zinc-500 tabular-nums">
													{transaction}
												</span>
											{/if}
										</td>
										<td class="px-4 py-2 text-zinc-600">{KIND_LABEL[deletion.kind]()}</td>
										<td class="min-w-40 px-4 py-2 break-words text-zinc-600">
											{deletion.tokenName}
										</td>
										<td class="px-4 py-2 whitespace-nowrap text-zinc-600 tabular-nums">
											{dayFormatter.format(deletion.dueAt)}
										</td>
										<td class="px-4 py-2 text-right">{@render keepButton(deletion)}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</form>
			</LongList>
		{/if}
	</section>
</main>
