<script lang="ts">
	import { fade } from 'svelte/transition';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import DateField from '$lib/components/ui/DateField.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import { formatCents } from '$lib/money/display';
	import { formatMonthLabel } from '$lib/domain/dateFormat';
	import { money, toInputValue, type Denomination } from '$lib/domain/money';
	import {
		planSchedule,
		readPlanEntry,
		planStanding,
		sameRepayment,
		type Owed,
		type PlanEntry,
		type TrackedPlan
	} from '$lib/domain/payoffPlan';
	import { MOTION, easeOut, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { inputBase } from '$lib/styles';

	/**
	 * How a card or an overdraft is repaid (#191): so much a month, or by a month. The other one is
	 * worked out as it is typed, by the function the server runs on what it receives.
	 */
	let {
		entry = $bindable(),
		looked = $bindable(),
		sent,
		from,
		current = null,
		today,
		denomination
	}: {
		entry: PlanEntry;
		/** The end the other tab was opened on, and what it was worked out from. */
		looked: { end: string; rate: string; owedCents: number | undefined } | null;
		/** What the form sends: `entry`, or the amount set as long as the end was only looked at. */
		sent: PlanEntry;
		/** What is owed and since when. Null while the balance typed is not one. */
		from: Owed | null;
		/** The plan already followed, with the balance typed: left as it is, it goes on. */
		current?: TrackedPlan | null;
		today: string;
		denomination: Denomination;
	} = $props();

	const amount = (cents: number) => formatCents(cents, getLocale(), denomination);
	const read = $derived(from && readPlanEntry(sent, { from, denomination, today }));
	const plan = $derived(read && 'plan' in read ? read.plan : null);
	const schedule = $derived.by(() => {
		if (!from || !plan) return [];
		return current && sameRepayment(plan, current.plan)
			? planStanding(current, today).coming
			: (planSchedule(from, plan) ?? []);
	});
	const interest = $derived(schedule.reduce((sum, payment) => sum + payment.interestCents, 0));
	// A field still empty is not a mistake yet, and a malformed one is said when the form is sent.
	const mistake = $derived.by(() => {
		if (!read || !('refused' in read)) return null;
		if (read.refused === 'never') return m.plan_error_never();
		return read.refused === 'end' && entry.end !== '' ? m.plan_error_end() : null;
	});

	/** What was just worked out goes on in the other tab, to be corrected rather than typed again. */
	function choose(fix: PlanEntry['fix']): void {
		if (fix === entry.fix) return;
		if (fix === 'end') {
			entry.end = schedule.at(-1)?.date ?? '';
			looked = { end: entry.end, rate: entry.rate, owedCents: from?.owedCents };
		} else if (plan && sent.fix === 'end') {
			entry.payment = toInputValue(
				money(plan.paymentCents, denomination.currency, denomination.exponent),
				getLocale()
			);
		}
		entry.fix = fix;
	}
</script>

<div>
	<SegmentedControl
		ariaLabel={m.plan_fix_label()}
		options={[
			{ value: 'amount', label: m.plan_fix_amount() },
			{ value: 'end', label: m.loan_know_end() }
		]}
		value={entry.fix}
		onValueChange={(value) => choose(value === 'end' ? 'end' : 'amount')}
	/>
	<input type="hidden" name="planFix" value={sent.fix} />
	{#if entry.fix === 'end'}<input type="hidden" name="loanPayment" value={entry.payment} />{/if}
</div>
<div class="grid items-end gap-3 min-[360px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
	{#if entry.fix === 'amount'}
		<MoneyInput
			name="loanPayment"
			label={m.plan_amount_label()}
			labelClass="text-xs font-medium text-zinc-600"
			bind:value={entry.payment}
			currency={denomination.currency}
			required={false}
			allowZero={false}
		/>
	{:else}
		<label class="block text-xs font-medium text-zinc-600">
			{m.plan_end_label()}
			<div class="mt-1.5">
				<DateField name="planEnd" value={entry.end} onvalue={(iso) => (entry.end = iso)} />
			</div>
		</label>
	{/if}
	<div class="text-xs font-medium text-zinc-600">
		<div class="flex h-4 items-center">
			<label for="plan-rate" class="whitespace-nowrap">{m.plan_rate_label()}</label>
			<InfoTip text={m.plan_rate_info()} />
		</div>
		<input
			id="plan-rate"
			name="loanRate"
			inputmode="decimal"
			autocomplete="off"
			class="mt-1.5 w-full text-right tabular-nums {inputBase}"
			bind:value={entry.rate}
		/>
	</div>
</div>
{#if mistake}
	<AlertBanner variant="error">{mistake}</AlertBanner>
{:else if plan && schedule.length > 0}
	<!-- Fades in once, then its figures change in place (DESIGN.md, Motion). -->
	<dl
		class="space-y-1 text-sm"
		aria-live="polite"
		in:fade={{ duration: motionDuration(MOTION.overlayInMs), easing: easeOut }}
	>
		<div class="flex min-h-8 items-center justify-between gap-3">
			<dt class="text-zinc-600">
				{entry.fix === 'end' ? m.plan_amount_label() : m.plan_last()}
			</dt>
			<dd class="text-right text-lg font-semibold text-zinc-900 tabular-nums">
				{entry.fix === 'end'
					? amount(plan.paymentCents)
					: formatMonthLabel(schedule.at(-1)!.date.slice(0, 7), getLocale())}
			</dd>
		</div>
		<div class="flex min-h-8 items-center justify-between gap-3">
			<dt class="flex items-center text-zinc-600">
				{m.loan_found_interest()}
				<InfoTip text={m.plan_interest_info()} />
			</dt>
			<dd class="text-right font-semibold text-zinc-900 tabular-nums">{amount(interest)}</dd>
		</div>
	</dl>
{/if}
