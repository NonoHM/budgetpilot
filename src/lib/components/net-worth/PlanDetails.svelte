<script lang="ts">
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import HeroFigures from '$lib/components/ui/HeroFigures.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import ProgressBar from '$lib/components/ui/ProgressBar.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import RollingAmount from '$lib/components/ui/RollingAmount.svelte';
	import { formatCents } from '$lib/domain/budget';
	import { formatMonthLabel, formatShortDate } from '$lib/domain/dateFormat';
	import type { Denomination } from '$lib/domain/money';
	import type { NetWorthAccountType } from '$lib/domain/netWorth';
	import { catchUpCents, planStanding, type TrackedPlan } from '$lib/domain/payoffPlan';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, sectionTitle } from '$lib/styles';
	import { planStatus } from './planStatus';
	import RepaymentYears from './RepaymentYears.svelte';

	/** A card or an overdraft: what is left, until when, and whether the plan is kept (#191). */
	let {
		account,
		tracked,
		today,
		onupdate,
		onadjust
	}: {
		account: Denomination & {
			type: NetWorthAccountType;
			synced: boolean;
			owedCents: number | null;
		};
		tracked: TrackedPlan;
		today: string;
		/** Opens the account on its balance, for today. */
		onupdate: () => void;
		/** Opens the account on its plan, with this payment. */
		onadjust: (paymentCents: number) => void;
	} = $props();

	const standing = $derived(planStanding(tracked, today));
	const catchUp = $derived(
		catchUpCents(tracked, standing, { owedCents: account.owedCents ?? 0, day: today })
	);
	const status = $derived(planStatus(standing));
	const { start, latest, plan } = $derived(tracked);
	const left = $derived(Math.max(0, latest.owedCents));
	const repaid = $derived(Math.max(0, start.owedCents - left));
	const amount = (cents: number) => formatCents(cents, getLocale(), account);
	const month = (value: string) => formatMonthLabel(value, getLocale());
	const day = (iso: string) => formatShortDate(iso, getLocale());
</script>

<div>
	<HeroFigures
		denomination={account}
		lead={{ label: account.type === 'debt' ? m.loan_left() : m.plan_overdraft(), cents: left }}
		figures={standing.end && !standing.stale
			? [
					{ label: m.plan_last(), text: month(standing.end) },
					{ label: m.loan_found_interest(), cents: standing.interestCents, tone: 'out' }
				]
			: []}
	/>
	<div class="mt-1 flex min-h-11 items-center px-5 text-xs text-zinc-500 lg:px-8">
		{account.type === 'debt' ? m.plan_as_of({ date: day(latest.day) }) : m.plan_low()}
		<InfoTip text={account.type === 'debt' ? m.plan_as_of_info() : m.plan_low_info()} />
		<!-- A plan that waits for a balance asks for it in its own card, and a bank gives its own. -->
		{#if !account.synced && !standing.stale}
			<TapLink class="ml-auto whitespace-nowrap" onclick={onupdate}>{m.plan_update()}</TapLink>
		{/if}
	</div>
</div>

{#if standing.status === 'repaid'}
	<AlertBanner variant="success">{m.loan_repaid()}</AlertBanner>
{:else}
	<div class="{cardBase} p-5">
		<div class="flex items-center justify-between gap-4">
			<h2 class={sectionTitle}>{m.plan_heading()}</h2>
			<Badge tone={status.tone}>{status.label}</Badge>
		</div>
		<div class="mt-1 flex flex-wrap items-baseline justify-between gap-x-4">
			<span class="text-2xl font-semibold tabular-nums">
				<RollingAmount
					cents={plan.paymentCents}
					text={m.loan_per_month({ amount: amount(plan.paymentCents) })}
				/>
			</span>
			<span class="text-xs text-zinc-500">{m.plan_since({ date: day(start.day) })}</span>
		</div>
		<ProgressBar class="mt-4" percent={(repaid / start.owedCents) * 100} tone={status.bar} />
		<p class="mt-2 text-xs text-zinc-500 tabular-nums">
			{m.plan_repaid_part({ amount: amount(repaid), total: amount(start.owedCents) })}
		</p>
		{#if standing.stale}
			<div
				class="mt-4 flex flex-col gap-3 border-t border-zinc-100 pt-4 lg:flex-row lg:items-center lg:justify-between"
			>
				<p class="text-sm text-zinc-600">{m.plan_stale_text({ date: day(latest.day) })}</p>
				{#if !account.synced}
					<Button size="field" class="lg:shrink-0" onclick={onupdate}>{m.plan_update()}</Button>
				{/if}
			</div>
		{:else if standing.status === 'late'}
			<div class="mt-4 space-y-3 border-t border-zinc-100 pt-4 text-sm">
				<dl class="flex justify-between gap-4">
					<div>
						<dt class="text-zinc-500">{m.plan_expected()}</dt>
						<dd class="font-semibold tabular-nums">{amount(standing.expectedCents)}</dd>
					</div>
					<div class="text-right">
						<dt class="text-zinc-500">{m.plan_actual()}</dt>
						<dd class="font-semibold tabular-nums">{amount(left)}</dd>
					</div>
				</dl>
				{#if !standing.end}
					<p class="text-zinc-600">{m.plan_never_text()}</p>
				{/if}
				{#if catchUp && standing.plannedEnd}
					<div
						class="flex items-center justify-between gap-3 rounded-xl bg-zinc-50 py-2 pr-2 pl-3.5"
					>
						<span class="text-zinc-900">
							{m.plan_keep({ amount: amount(catchUp), month: month(standing.plannedEnd) })}
						</span>
						<Button
							variant="secondary"
							size="field"
							class="shrink-0"
							onclick={() => onadjust(catchUp)}
						>
							{m.plan_keep_use()}
						</Button>
					</div>
				{/if}
			</div>
		{/if}
	</div>
	{#if standing.coming.length > 0 && !standing.stale}
		<RepaymentYears coming={standing.coming} denomination={account} byMonth />
	{/if}
{/if}
