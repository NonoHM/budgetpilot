<script lang="ts">
	import { page } from '$app/state';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import LongList from '$lib/components/ui/LongList.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { shownCount } from '$lib/domain/paging';
	import { enhance } from '$lib/forms/enhance';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ReauthDialog } from '$lib/reauthDialog.svelte';
	import { cardBase, pageShell, pageTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	/**
	 * Which account a statement's own number goes to, as the member answered it (#599). Each row names
	 * the number by its last four, never the key it is stored under.
	 */
	let { data, form }: PageProps = $props();

	const locale = getLocale();
	const day = (date: Date) => formatShortDate(date.toISOString().slice(0, 10), locale);
	const total = $derived(data.paging.total);
	const narrowed = $derived(Boolean(page.url.searchParams.get('q')));
	const countLine = $derived(
		total === 1
			? m.settings_remembered_accounts_count_one({ count: 1 })
			: m.settings_remembered_accounts_count_many({ count: shownCount(data.paging, locale) })
	);
	const used = (count: number) =>
		count === 1
			? m.settings_remembered_accounts_used_one({ count })
			: m.settings_remembered_accounts_used({ count });

	let forgetting = $state<PageProps['data']['rememberedAccounts'][number] | null>(null);
	const dialog = new ReauthDialog(
		() => 'rememberedAccountError',
		() => (forgetting = null)
	);
</script>

<svelte:head>
	<title>{m.settings_remembered_accounts_heading()} · BudgetPilot</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<PageTrail of="/settings/remembered-accounts" />
		<div class="flex items-center">
			<h1 class={pageTitle}>{m.settings_remembered_accounts_heading()}</h1>
			<InfoTip text={m.settings_remembered_accounts_info()} />
		</div>
		{#if form && 'rememberedAccountSuccess' in form}
			{#key form}
				<AlertBanner variant="success">{form.rememberedAccountSuccess}</AlertBanner>
			{/key}
		{/if}

		{#if total === 0 && !narrowed}
			<EmptyState
				title={m.settings_remembered_accounts_empty_title()}
				description={m.settings_remembered_accounts_empty()}
			/>
		{:else}
			<LongList
				paging={data.paging}
				count={countLine}
				search={m.settings_remembered_accounts_search()}
			>
				<ul class="{cardBase} divide-y divide-zinc-100">
					{#each data.rememberedAccounts as remembered (remembered.id)}
						<li class="flex items-center justify-between gap-3 px-4 py-3 lg:px-5">
							<div class="min-w-0">
								<p class="flex min-w-0 items-center gap-2 text-sm font-medium text-zinc-900">
									<span class="tabular-nums">···{remembered.fragment}</span>
									<Icon name="arrow-right" class="h-3.5 w-3.5 shrink-0 text-zinc-400" />
									<span class="truncate" title={remembered.accountName}>
										{remembered.accountName}
									</span>
								</p>
								<p class="mt-1 text-xs text-zinc-500">
									{m.settings_remembered_accounts_remembered_on({
										date: day(remembered.rememberedAt)
									})} · {used(remembered.useCount)}
								</p>
							</div>
							<Button
								variant="ghost"
								size="field"
								class="-mr-2 shrink-0"
								aria-label={m.settings_remembered_accounts_forget_aria({
									fragment: remembered.fragment
								})}
								onclick={() => (forgetting = remembered)}
							>
								{m.settings_mappings_forget()}
							</Button>
						</li>
					{/each}
				</ul>
			</LongList>
		{/if}
	</section>
</main>

<form
	bind:this={dialog.formEl}
	method="POST"
	action={actionHere(page.url, 'forgetRememberedAccount')}
	use:enhance={dialog.submit}
>
	<input type="hidden" name="id" value={forgetting?.id ?? ''} />
	<ConfirmDialog
		open={forgetting !== null}
		title={m.settings_remembered_accounts_confirm_title({
			fragment: forgetting?.fragment ?? ''
		})}
		confirmLabel={m.settings_mappings_forget()}
		tone="danger"
		phase={dialog.phase}
		error={dialog.error}
		onClose={dialog.close}
	>
		<p class="text-sm text-zinc-600">{m.settings_remembered_accounts_confirm_body()}</p>
	</ConfirmDialog>
</form>
