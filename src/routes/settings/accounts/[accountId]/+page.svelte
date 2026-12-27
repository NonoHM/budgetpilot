<script lang="ts" module>
	/** The last comparison, in memory only: a SvelteKit snapshot would write it to sessionStorage. */
	let kept: { accountId: string; date: string; balance: string } | null = null;
</script>

<script lang="ts">
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import DateField from '$lib/components/ui/DateField.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { formatCents } from '$lib/domain/budget';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { money, toInputValue } from '$lib/domain/money';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, pageShell, pageTitle, sectionTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	/** Every form carries it: a post made without JavaScript replaces the query. */
	const parent = $derived(data.fromNetWorth ? '&from=net-worth' : '');
	const account = $derived(data.account);
	const last = $derived(account.last);
	const gap = $derived(form?.gap ?? null);
	const removable = $derived(gap?.standing?.removable);
	const amount = (cents: number) => formatCents(cents, getLocale(), account);
	const day = (iso: string) => formatShortDate(iso, getLocale());

	// A balance dated before the last statement would be refused, so it is not offered.
	const offered = $derived(
		account.synced && (!last || account.synced.date > last.date) ? account.synced : null
	);
	// Opening a transaction of the gap and coming back keeps the statement being checked.
	let compared = $state.raw<{ date: string; balance: string } | null>(null);
	beforeNavigate(() => {
		kept = form?.values ? { accountId: account.id, ...form.values } : null;
	});
	afterNavigate(({ type }) => {
		if (type === 'popstate' && kept?.accountId === account.id) compared = kept;
	});
	const startValues = $derived(
		form?.values ??
			(form ? null : compared) ?? {
				date: offered?.date ?? data.today,
				balance: offered
					? toInputValue(
							money(offered.balanceCents, account.currency, account.exponent),
							getLocale()
						)
					: ''
			}
	);
	// Writable: what the member types wins until the server answers.
	let balance = $derived(startValues.balance);

	let comparing = $state(false);
	/** The button waiting for its answer: the id it removes, or an empty string for the one that adds. */
	let adjusting = $state<string | null>(null);
	let confirmingClear = $state(false);
	let clearing = $state(false);

	const card = `${cardBase} p-5`;
	const eyebrow = 'font-sans text-[11px] font-semibold tracking-wide text-zinc-500 uppercase';
	const refusedDate = $derived(form?.refused?.startsWith('date') ?? false);
</script>

<svelte:head>
	<title>{m.statement_check()} · {account.displayName}</title>
</svelte:head>

{#snippet viewTransactions(ids: string)}
	<TapLink
		href={resolve(`/transactions?ids=${encodeURIComponent(ids)}`)}
		class="-my-2.5 shrink-0 self-center"
	>
		{m.imports_view()}
	</TapLink>
{/snippet}

{#snippet viewAdjustment()}
	{@render viewTransactions(form?.adjustmentId ?? '')}
{/snippet}

{#snippet adjustForm(label: string, info: string, remove = '')}
	<form
		method="POST"
		action={`?/adjust${parent}`}
		class="mt-3 flex items-center"
		use:enhance={() => {
			adjusting = remove;
			return async ({ update }) => {
				await update({ reset: false });
				adjusting = null;
			};
		}}
	>
		<!-- What was compared, not what the fields above hold now. -->
		<input type="hidden" name="date" value={form?.values?.date} />
		<input type="hidden" name="balance" value={form?.values?.balance} />
		<input type="hidden" name="difference" value={gap?.differenceCents} />
		{#if remove}
			<input type="hidden" name="remove" value={remove} />
		{/if}
		<Button
			type="submit"
			variant="secondary"
			size="field"
			loading={adjusting === remove}
			disabled={adjusting !== null}
		>
			{label}
		</Button>
		<InfoTip text={info} />
	</form>
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-2xl space-y-4">
		{#if data.fromNetWorth}
			<BackLink href={resolve('/net-worth')} label={m.nav_net_worth()} />
		{:else}
			<BackLink href={`${resolve('/settings')}?view=data#comptes`} label={m.statement_back()} />
		{/if}
		<div>
			<h1 class={pageTitle}>{m.statement_check()}</h1>
			<p class="mt-1 text-sm text-zinc-600">{account.displayName}</p>
		</div>

		{#if form?.success}
			<AlertBanner
				variant="success"
				autoDismissMs={form.adjustmentId ? Infinity : undefined}
				action={form.adjustmentId ? viewAdjustment : undefined}
			>
				{form.success}
			</AlertBanner>
		{/if}

		<form
			method="POST"
			action={`?/compare${parent}`}
			class={card}
			use:enhance={() => {
				comparing = true;
				return async ({ update }) => {
					await update({ reset: false });
					comparing = false;
				};
			}}
		>
			<div class="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
				<div>
					<label for="statement-date" class="mb-1.5 block text-sm font-medium text-zinc-700">
						{m.statement_date_label()}
					</label>
					<!-- Rebuilt with the balance: alone, it keeps a typed date when its value is unchanged. -->
					{#key startValues}
						<DateField
							id="statement-date"
							name="date"
							value={startValues.date}
							max={data.today}
							required
						/>
					{/key}
					{#if refusedDate}
						<p role="alert" class="mt-1 text-sm text-rose-700">{form?.error}</p>
					{/if}
				</div>
				<MoneyInput
					name="balance"
					label={m.statement_balance_label()}
					bind:value={balance}
					currency={account.currency}
					allowNegative
					error={form?.refused === 'balance' ? form.error : undefined}
				/>
				<div class="sm:pt-[26px]">
					<Button type="submit" size="field" class="w-full sm:w-auto" loading={comparing}>
						{last ? m.statement_compare() : m.common_save()}
					</Button>
				</div>
			</div>
			{#if !form && !compared && offered}
				<p class="mt-3 text-xs text-zinc-500">
					{m.statement_synced_hint()}
				</p>
			{/if}
			{#if !last}
				<p class="mt-3 text-xs text-zinc-500">{m.statement_first_hint()}</p>
			{/if}
			{#if form?.error && !refusedDate && form.refused !== 'balance'}
				<AlertBanner variant="error" class="mt-3">{form.error}</AlertBanner>
			{/if}
		</form>

		<!-- Mounted before the result: a region that arrives with its text is often not announced. -->
		<p role="status" class="sr-only">
			{#if gap}{m.statement_gap_heading()}. {m.statement_gap_difference()}
				{amount(gap.differenceCents)}{/if}
		</p>

		{#if gap}
			<div class={card} data-testid="gap">
				<h2 class="{sectionTitle} text-zinc-900">
					{m.statement_gap_heading()}
				</h2>
				<dl class="mt-3 space-y-2 text-sm">
					<div class="flex items-baseline justify-between gap-4">
						<dt class="text-zinc-600">{m.statement_gap_statement()}</dt>
						<dd class="tabular-nums">{amount(gap.statementCents)}</dd>
					</div>
					<div class="flex items-baseline justify-between gap-4">
						<dt class="text-zinc-600">{m.statement_gap_transactions()}</dt>
						<dd class="tabular-nums">{amount(gap.computedCents)}</dd>
					</div>
					<div class="flex items-center justify-between gap-4 border-t border-zinc-200 pt-1">
						<dt class="flex items-center font-semibold text-zinc-900">
							{m.statement_gap_difference()}
							<InfoTip text={m.statement_gap_causes()} />
						</dt>
						<dd class="text-base font-semibold text-zinc-900 tabular-nums">
							{amount(gap.differenceCents)}
						</dd>
					</div>
				</dl>
				{#if gap.earlierDifferenceCents}
					<p class="mt-1 text-sm text-amber-800">
						{m.statement_gap_earlier({ amount: amount(gap.earlierDifferenceCents) })}
					</p>
				{/if}

				{#if gap.standing}
					<div class="mt-3 flex items-center justify-between gap-4 text-sm text-zinc-600">
						<p>
							{removable ? m.statement_adjust_standing() : m.statement_adjust_standing_delete()}
						</p>
						{@render viewTransactions(gap.standing.ids.join(','))}
					</div>
				{/if}
				{#if removable}
					{@render adjustForm(
						m.statement_adjust_remove({ amount: amount(removable.amountCents) }),
						m.statement_adjust_remove_info({ date: day(removable.date) }),
						removable.id
					)}
				{/if}
				{#if gap.adjustable}
					{@render adjustForm(
						m.statement_adjust({ amount: amount(gap.differenceCents) }),
						m.statement_adjust_info()
					)}
				{:else}
					<p class="mt-3 text-sm text-zinc-600">{m.statement_error_not_adjustable()}</p>
				{/if}

				{#if gap.rows.length === 0}
					<p class="mt-4 text-sm text-zinc-600">
						{m.statement_gap_no_rows({ date: day(gap.since) })}
					</p>
				{:else}
					<h3 class="mt-5 {eyebrow}">{m.statement_gap_rows({ date: day(gap.since) })}</h3>
					<ul class="mt-1 divide-y divide-zinc-100">
						{#each gap.rows as row (row.id)}
							<li>
								<TapLink
									href={resolve(`/transactions?ids=${encodeURIComponent(row.id)}`)}
									class="w-full gap-4"
								>
									<span class="min-w-0 flex-1 truncate">{row.label}</span>
									<span class="shrink-0 text-xs font-normal text-zinc-500">{day(row.date)}</span>
									<span class="w-24 shrink-0 text-right font-normal text-zinc-900 tabular-nums">
										{formatCents(row.amountCents, getLocale(), row)}
									</span>
									<Icon name="chevron-right" class="-ml-2 h-4 w-4 shrink-0 text-zinc-500" />
								</TapLink>
							</li>
						{/each}
					</ul>
					{#if gap.rowCount > gap.rows.length}
						<p class="mt-2 text-xs text-zinc-500">
							{m.statement_gap_rows_latest({ shown: gap.rows.length, count: gap.rowCount })}
						</p>
					{/if}
				{/if}
			</div>
		{/if}

		{#if last}
			<div class={card}>
				<h2 class={eyebrow}>{m.statement_last_heading()}</h2>
				<p class="mt-2 flex items-baseline justify-between gap-4 text-sm">
					<span class="text-zinc-600">{day(last.date)}</span>
					<span class="font-medium tabular-nums">{amount(last.balanceCents)}</span>
				</p>
				{#if account.openingCents !== null}
					<p class="mt-1 flex items-baseline justify-between gap-4 text-sm">
						<span class="text-zinc-600">{m.statement_opening()}</span>
						<span class="tabular-nums">{amount(account.openingCents)}</span>
					</p>
				{/if}
				{#if last.differenceCents !== 0 && !gap?.earlierDifferenceCents}
					<p class="mt-1 text-sm text-amber-800">
						{last.differenceCents === null
							? m.statement_last_unknown()
							: m.statement_last_off({ amount: amount(last.differenceCents) })}
					</p>
				{/if}
				<div class="mt-2 -ml-3">
					<Button type="button" variant="ghost" size="sm" onclick={() => (confirmingClear = true)}>
						{m.statement_clear()}
					</Button>
				</div>
			</div>
		{/if}
	</section>
</main>

<form
	method="POST"
	action={`?/clear${parent}`}
	use:enhance={() => {
		clearing = true;
		return async ({ update }) => {
			await update();
			clearing = false;
			confirmingClear = false;
		};
	}}
>
	<ConfirmDialog
		open={confirmingClear}
		title={m.statement_clear_title()}
		confirmLabel={m.statement_clear_confirm()}
		tone="danger"
		confirmLoading={clearing}
		onClose={() => (confirmingClear = false)}
	>
		<p class="text-sm text-zinc-600">{m.statement_clear_body()}</p>
	</ConfirmDialog>
</form>
