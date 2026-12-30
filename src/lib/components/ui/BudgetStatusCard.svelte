<script lang="ts">
	import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
	import type { Snippet } from 'svelte';
	import { formatCents, formatBudgetDelta } from '$lib/money/display';
	import { cardBase } from '$lib/styles';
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
		variant = 'card',
		showBadge = variant === 'card',
		actions,
		denomination
	}: {
		categoryLabel: string;
		spentCents: number;
		/** Ceiling including `carriedCents`, which is already counted in it (#1456). */
		limitCents: number;
		carriedCents?: number;
		variant?: 'card' | 'plain';
		showBadge?: boolean;
		actions?: Snippet;
		/** The pair the amounts are in (#1451): the row's own when it carries one, else the base. */
		denomination?: Denomination;
	} = $props();

	const unit = $derived(denomination ?? baseDenomination());

	const delta = $derived(formatBudgetDelta(spentCents, limitCents, unit));
	const barPercent = $derived(
		limitCents > 0 ? Math.min(Math.round((spentCents / limitCents) * 100), 100) : 0
	);

	function statusLabel(status: 'ok' | 'near_limit' | 'over_budget'): string {
		if (status === 'over_budget') return m.budgets_status_over();
		if (status === 'near_limit') return m.budgets_status_near_limit();
		return m.budgets_status_ok();
	}
</script>

<div class={variant === 'card' ? `${cardBase} p-4` : ''}>
	<div class="flex items-center justify-between gap-3">
		<div class="flex min-w-0 items-center gap-2">
			<span class="truncate text-sm font-semibold text-zinc-900">{categoryLabel}</span>
			{#if showBadge}
				<span class="shrink-0">
					<Badge
						tone={delta.tone === 'positive'
							? 'success'
							: delta.tone === 'warning'
								? 'warning'
								: 'danger'}
					>
						{statusLabel(delta.status)}
					</Badge>
				</span>
			{/if}
		</div>
		{#if actions}
			<!-- -my-3 cancels the 44px IconButton touch target's height so the row
			     stays text-height and the glyph optically centers on the title line
			     (22px icon center - 12px = ~10px, the text-sm line center). -->
			<div class="-my-3 flex shrink-0 items-center">
				{@render actions()}
			</div>
		{/if}
	</div>

	<ProgressBar
		class={variant === 'plain' ? 'mt-1.5' : 'mt-2'}
		percent={barPercent}
		tone={delta.status === 'ok' ? 'ok' : delta.status === 'near_limit' ? 'warning' : 'danger'}
	/>

	<div data-amounts class="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
		<div
			class="text-zinc-900 tabular-nums"
			class:font-semibold={variant === 'card'}
			class:font-medium={variant === 'plain'}
		>
			<!-- The space before the <span> must sit between the two nodes: Svelte
			     silently trims leading/trailing whitespace inside an element, so a
			     space at the start of the span's own content would be dropped. -->
			{formatCents(spentCents, getLocale(), unit)}
			<span class="font-normal whitespace-nowrap text-zinc-400">
				/ {formatCents(limitCents, getLocale(), unit)}
			</span>
		</div>
		<div
			class="shrink-0 text-xs tabular-nums"
			class:text-emerald-600={delta.tone === 'positive'}
			class:text-amber-600={delta.tone === 'warning'}
			class:text-rose-600={delta.tone === 'danger'}
		>
			{delta.text}
		</div>
	</div>
	{#if carriedCents > 0}
		<p class="mt-1 text-xs text-zinc-500 tabular-nums">
			{m.budgets_carried_over({ amount: formatCents(carriedCents, getLocale(), unit) })}
		</p>
	{/if}
</div>
