<script lang="ts">
	import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
	import { formatCents, formatBudgetDelta } from '$lib/money/display';
	import { isUsedUp } from '$lib/domain/budget';
	import { fitFontSize } from '$lib/domain/textFit';
	import Badge from '$lib/components/ui/Badge.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { Denomination } from '$lib/domain/money';
	import { baseDenomination } from '$lib/money/baseDenomination';

	let {
		categoryLabel,
		spentCents,
		limitCents,
		carriedCents = 0,
		variant = 'plain',
		denomination
	}: {
		categoryLabel: string;
		spentCents: number;
		/** Ceiling including `carriedCents`, which is already counted in it (#1456). */
		limitCents: number;
		carriedCents?: number;
		/** `lead` puts what is left first, large (#1877); `plain` is the short row of a list. */
		variant?: 'plain' | 'lead';
		/** The pair the amounts are in (#1451): the row's own when it carries one, else the base. */
		denomination?: Denomination;
	} = $props();

	const unit = $derived(denomination ?? baseDenomination());
	const amount = (cents: number) => formatCents(cents, getLocale(), unit);

	const delta = $derived(formatBudgetDelta(spentCents, limitCents, unit));
	const usedUp = $derived(isUsedUp(spentCents, limitCents));
	const over = $derived(delta.status === 'over_budget');
	const left = $derived(amount(Math.abs(limitCents - spentCents)));
	const barPercent = $derived(
		limitCents > 0 ? Math.min(Math.round((spentCents / limitCents) * 100), 100) : 0
	);
</script>

{#snippet bar(className: string)}
	<ProgressBar
		class={className}
		percent={barPercent}
		tone={over
			? 'danger'
			: delta.status === 'near_limit'
				? 'warning'
				: variant === 'lead'
					? 'neutral'
					: 'ok'}
	/>
{/snippet}

<div>
	<div class="flex min-w-0 items-center gap-2 {variant === 'lead' ? 'min-h-6' : ''}">
		<span class="truncate text-sm font-semibold text-zinc-900">{categoryLabel}</span>
		<!-- « over » is a word of the figure already; near the limit is only a colour without this. -->
		{#if variant === 'lead' && delta.status === 'near_limit'}
			<span class="shrink-0">
				<Badge tone="warning">
					{usedUp ? m.budget_delta_used_up() : m.budgets_status_near_limit()}
				</Badge>
			</span>
		{/if}
	</div>

	{#if variant === 'lead'}
		<p class="@container mt-1 flex flex-wrap items-baseline gap-x-2 text-sm text-zinc-500">
			<span
				data-left
				style:font-size={fitFontSize(1.25, [left])}
				class="font-semibold tabular-nums {over ? 'text-rose-600' : 'text-zinc-900'}"
			>
				{left}
			</span>
			{over ? m.budgets_over() : m.budgets_left()}
		</p>
		{@render bar('mt-2')}
		<p class="mt-2 text-xs text-zinc-500 tabular-nums">
			{m.budgets_spent_of({ spent: amount(spentCents), limit: amount(limitCents) })}
		</p>
	{:else}
		{@render bar('mt-1.5')}
		<div data-amounts class="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
			<div class="font-medium text-zinc-900 tabular-nums">
				<!-- The space before the <span> must sit between the two nodes: Svelte
				     silently trims leading/trailing whitespace inside an element, so a
				     space at the start of the span's own content would be dropped. -->
				{amount(spentCents)}
				<span class="font-normal whitespace-nowrap text-zinc-500">
					/ {amount(limitCents)}
				</span>
			</div>
			<div
				class="shrink-0 text-xs tabular-nums"
				class:text-emerald-600={delta.tone === 'positive'}
				class:text-amber-700={delta.tone === 'warning'}
				class:text-rose-600={delta.tone === 'danger'}
			>
				{delta.text}
			</div>
		</div>
	{/if}
	{#if carriedCents > 0}
		<p class="mt-1 text-xs text-zinc-500 tabular-nums">
			{m.budgets_carried_over({ amount: formatCents(carriedCents, getLocale(), unit) })}
		</p>
	{/if}
</div>
