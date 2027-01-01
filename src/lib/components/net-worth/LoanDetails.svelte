<script lang="ts">
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import HeroFigures from '$lib/components/ui/HeroFigures.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import RollingAmount from '$lib/components/ui/RollingAmount.svelte';
	import SplitBar from '$lib/components/ui/SplitBar.svelte';
	import { formatCents } from '$lib/money/display';
	import { formatMonthLabel, formatShortDate } from '$lib/domain/dateFormat';
	import type { LoanTerms } from '$lib/domain/loan';
	import { loanOutlook, type LoanStart } from '$lib/domain/loanTracking';
	import type { Denomination } from '$lib/domain/money';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, sectionTitle } from '$lib/styles';
	import RepaymentYears from './RepaymentYears.svelte';

	/** A loan, from what is left today to its last payment (#191). */
	let {
		account,
		from,
		terms,
		today
	}: {
		account: Denomination & { balanceCents: number };
		from: LoanStart;
		terms: LoanTerms;
		today: string;
	} = $props();

	const outlook = $derived(loanOutlook(from, terms, today));
	const next = $derived(outlook?.coming[0]);
	const amount = (cents: number) => formatCents(cents, getLocale(), account);
</script>

{#snippet part(label: string, cents: number, dot: string, end = false)}
	<div class={end ? 'text-right' : ''}>
		<dt class="flex items-center gap-1.5 text-zinc-500 {end ? 'justify-end' : ''}">
			<span class="size-2 rounded-full {dot}"></span>{label}
		</dt>
		<dd class="font-semibold tabular-nums"><RollingAmount {cents} text={amount(cents)} /></dd>
	</div>
{/snippet}

<div>
	<HeroFigures
		denomination={account}
		lead={{ label: m.loan_left(), cents: account.balanceCents }}
		figures={outlook && next
			? [
					{
						label: m.loan_end_label(),
						text: formatMonthLabel(outlook.end.slice(0, 7), getLocale())
					},
					{ label: m.loan_found_interest(), cents: outlook.interestCents, tone: 'out' }
				]
			: []}
	/>
	<p class="mt-1 flex items-center px-5 text-xs text-zinc-500 lg:px-8">
		{m.loan_since({ date: formatShortDate(from.day, getLocale()) })}
		<InfoTip text={m.loan_since_info()} />
	</p>
</div>

{#if !outlook}
	<AlertBanner variant="warning">{m.loan_never()}</AlertBanner>
{:else if !next}
	<AlertBanner variant="success">{m.loan_repaid()}</AlertBanner>
{:else}
	<div class="{cardBase} p-5">
		<div class="flex items-baseline justify-between gap-4">
			<h2 class={sectionTitle}>{m.loan_next_heading()}</h2>
			<span class="text-sm text-zinc-500">{formatShortDate(next.date, getLocale())}</span>
		</div>
		<div class="mt-1 text-2xl font-semibold tabular-nums">
			<RollingAmount
				cents={next.principalCents + next.interestCents}
				text={amount(next.principalCents + next.interestCents)}
			/>
		</div>
		<SplitBar class="mt-4" thick kept={next.principalCents} cost={next.interestCents} />
		<dl class="mt-3 flex justify-between gap-4 text-sm">
			{@render part(m.loan_principal(), next.principalCents, 'bg-zinc-800')}
			{@render part(m.loan_interest(), next.interestCents, 'bg-negative', true)}
		</dl>
	</div>

	<RepaymentYears coming={outlook.coming} denomination={account} />
{/if}
