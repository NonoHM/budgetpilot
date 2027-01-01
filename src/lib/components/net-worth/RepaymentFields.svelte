<script lang="ts">
	import { untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Collapsible from '$lib/components/ui/Collapsible.svelte';
	import DateField from '$lib/components/ui/DateField.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import SegmentedControl from '$lib/components/ui/SegmentedControl.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { formatCents } from '$lib/money/display';
	import { formatMonthLabel, formatShortDate } from '$lib/domain/dateFormat';
	import {
		loanOutlook,
		nextDueDate,
		readLoanEntry,
		type LoanStart,
		type LoanStanding
	} from '$lib/domain/loanTracking';
	import {
		readPlanEntry,
		repaymentKindFor,
		type Owed,
		type PayoffPlan,
		type PlanEntry,
		type TrackedPlan
	} from '$lib/domain/payoffPlan';
	import { money, toInputValue, type Denomination } from '$lib/domain/money';
	import { MOTION, easeOut, motionDuration } from '$lib/motion';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { inputBase } from '$lib/styles';
	import PlanFields from './PlanFields.svelte';

	/**
	 * How a debt is repaid (#191), as a loan or as a plan. For a loan: the payment, then its end or its
	 * rate. The other one is worked out as it is typed, by the function the server runs on what it
	 * receives.
	 */
	let {
		from,
		denomination,
		today,
		standing = null,
		detected = null,
		startOpen = false,
		name,
		kinds,
		owed,
		plan = null,
		current = null
	}: {
		/** The balance the terms start from and its day. Null while the balance typed is not one. */
		from: LoanStart | null;
		denomination: Denomination;
		today: string;
		/** The newest balance entered and its terms, when there are some. */
		standing?: LoanStanding | null;
		detected?: { label: string; amountCents: number } | null;
		startOpen?: boolean;
		/** The account's name, which tells a card from a loan until the member says. */
		name: string;
		/** What this account can follow: a bank's balance and an overdraft have no loan. */
		kinds: 'both' | 'plan';
		/** What a plan has to repay, and since when. Null while the balance typed is not one. */
		owed: Owed | null;
		/** The plan to open on. */
		plan?: PayoffPlan | null;
		/** The plan already followed, with the balance typed as its latest. */
		current?: TrackedPlan | null;
	} = $props();

	const inputOf = (cents: number) =>
		toInputValue(money(cents, denomination.currency, denomination.exponent), getLocale());
	const rateOf = (ppm: number) =>
		(ppm / 10_000).toLocaleString(getLocale(), {
			useGrouping: false,
			minimumFractionDigits: 2,
			maximumFractionDigits: 4
		});

	const percent = (ppm: number) =>
		(ppm / 1_000_000).toLocaleString(getLocale(), {
			style: 'percent',
			minimumFractionDigits: 2,
			maximumFractionDigits: 2
		});

	let open = $state(untrack(() => startOpen));
	// Once opened, what it holds is sent even when it is folded again.
	let opened = $state(untrack(() => startOpen));
	// Terms already kept open on their rate: they were stored as one, and a new payment moves the end.
	const seed = untrack(() => standing?.terms);
	let payment = $state(seed ? inputOf(seed.paymentCents) : '');
	let know = $state<'end' | 'rate'>(seed ? 'rate' : 'end');
	let end = $state('');
	let rate = $state(seed ? rateOf(seed.ratePpm) : '');
	let next = $state(seed ? untrack(() => nextDueDate(seed, today)) : '');

	let chosen = $state<'loan' | 'plan' | null>(
		untrack(() => (plan ? 'plan' : standing ? 'loan' : null))
	);
	const kind = $derived(kinds === 'plan' ? 'plan' : (chosen ?? repaymentKindFor(name)));
	const planSeed = untrack(() => plan);
	let planEntry = $state<PlanEntry>({
		fix: 'amount',
		payment: planSeed ? inputOf(planSeed.paymentCents) : '',
		end: '',
		rate: planSeed ? rateOf(planSeed.ratePpm) : ''
	});

	const amount = (cents: number) => formatCents(cents, getLocale(), denomination);
	const read = $derived(
		from &&
			readLoanEntry({ payment, know, end, rate, next }, { from, denomination, today, standing })
	);
	const terms = $derived(read && 'terms' in read ? read.terms : null);
	const start = $derived(read && 'terms' in read ? read.from : null);
	const outlook = $derived(start && terms ? loanOutlook(start, terms, today) : null);
	// A field still empty is not a mistake yet, and a malformed one is said when the form is sent.
	const mistake = $derived.by(() => {
		if (!read || !('refused' in read)) return null;
		if (read.refused === 'never') return m.loan_error_rate();
		return read.refused === 'end' && end !== '' ? m.loan_error_end() : null;
	});
	/** The end this plan was opened on, and from what: left as it is, the amount set still holds. */
	let looked = $state<{ end: string; rate: string; owedCents: number | undefined } | null>(null);
	const planSent = $derived<PlanEntry>(
		planEntry.fix === 'end' &&
			looked?.end === planEntry.end &&
			looked.rate === planEntry.rate &&
			looked.owedCents === owed?.owedCents
			? { ...planEntry, fix: 'amount' }
			: planEntry
	);
	const readPlan = $derived(
		owed && readPlanEntry(planSent, { from: owed, denomination, today, kept: current?.plan })
	);
	const summary = $derived.by(() => {
		const typed = kind === 'loan' ? terms : readPlan && 'plan' in readPlan ? readPlan.plan : null;
		const shown = opened ? typed : (seed ?? planSeed);
		return shown
			? m.loan_per_month({ amount: amount(shown.paymentCents) })
			: open
				? ''
				: m.loan_none();
	});

	/** The rate just worked out goes on in the other tab, to be corrected rather than typed again. */
	function choose(to: 'end' | 'rate'): void {
		if (to === 'rate' && know === 'end' && terms) {
			rate = rateOf(terms.ratePpm);
			next = nextDueDate(terms, today);
		}
		know = to;
	}

	function toggle(): void {
		open = !open;
		opened = true;
	}
</script>

{#snippet found(label: string, value: string, info?: string)}
	<div class="flex min-h-8 items-center justify-between gap-3">
		<dt class="flex items-center text-zinc-600">
			{label}
			{#if info}<InfoTip text={info} />{/if}
		</dt>
		<dd class="text-right font-semibold text-zinc-900 tabular-nums">{value}</dd>
	</div>
{/snippet}

<!-- Opened on purpose from the card or the loan's page: a phone shows it, not the fields above. -->
<div
	class="scroll-mt-4 rounded-xl border border-zinc-200"
	{@attach (box) => {
		if (untrack(() => startOpen)) requestAnimationFrame(() => box.scrollIntoView());
	}}
>
	<Collapsible label={m.loan_section()} value={summary} {open} ontoggle={toggle}>
		<div class="space-y-4 border-t border-zinc-100 px-3 pt-3 pb-4">
			{#if kinds === 'both'}
				<label class="block text-xs font-medium text-zinc-600">
					{m.plan_kind_label()}
					<div class="mt-1.5">
						<Select
							value={kind}
							options={[
								{ value: 'loan', label: m.plan_kind_loan() },
								{ value: 'plan', label: m.plan_kind_plan() }
							]}
							onValueChange={(value) => (chosen = value === 'plan' ? 'plan' : 'loan')}
							ariaLabel={m.plan_kind_label()}
						/>
					</div>
				</label>
			{/if}
			{#if kind === 'plan'}
				<PlanFields
					bind:entry={planEntry}
					bind:looked
					sent={planSent}
					from={owed}
					{current}
					{today}
					{denomination}
				/>
			{:else}
				<div>
					<MoneyInput
						name="loanPayment"
						label={m.loan_payment_label()}
						labelClass="text-xs font-medium text-zinc-600"
						bind:value={payment}
						currency={denomination.currency}
						required={false}
						allowZero={false}
					/>
					{#if detected && payment === ''}
						<div class="flex items-center justify-between gap-3 text-xs text-zinc-500">
							<span class="min-w-0 truncate">
								{m.loan_detected({ label: detected.label, amount: amount(detected.amountCents) })}
							</span>
							<TapLink class="shrink-0" onclick={() => (payment = inputOf(detected.amountCents))}>
								{m.loan_detected_use()}
							</TapLink>
						</div>
					{/if}
				</div>
				<div>
					<div class="mb-1.5 text-xs font-medium text-zinc-600">{m.loan_know_label()}</div>
					<SegmentedControl
						ariaLabel={m.loan_know_label()}
						options={[
							{ value: 'end', label: m.loan_know_end() },
							{ value: 'rate', label: m.loan_know_rate() }
						]}
						value={know}
						onValueChange={(value) => choose(value === 'end' ? 'end' : 'rate')}
					/>
					<input type="hidden" name="loanKnow" value={know} />
				</div>
				{#if know === 'end'}
					<label class="block text-xs font-medium text-zinc-600">
						{m.loan_end_label()}
						<div class="mt-1.5">
							<DateField name="loanEnd" value={end} onvalue={(iso) => (end = iso)} />
						</div>
					</label>
				{:else}
					<div class="grid gap-3 min-[360px]:grid-cols-2">
						<label class="block text-xs font-medium text-zinc-600">
							{m.loan_rate_label()}
							<input
								name="loanRate"
								inputmode="decimal"
								autocomplete="off"
								class="mt-1.5 w-full text-right tabular-nums {inputBase}"
								bind:value={rate}
							/>
						</label>
						<label class="block text-xs font-medium text-zinc-600">
							{m.loan_next_label()}
							<div class="mt-1.5">
								<DateField name="loanNext" value={next} onvalue={(iso) => (next = iso)} />
							</div>
						</label>
					</div>
				{/if}
				{#if mistake}
					<AlertBanner variant="error">{mistake}</AlertBanner>
				{:else if start && terms && outlook}
					<!-- It appears once, when there is enough to work it out. The figures then change in place:
				     a figure that moves at each key would be in the way of typing (DESIGN.md, Motion). -->
					<dl
						class="space-y-1 text-sm"
						aria-live="polite"
						in:fade={{ duration: motionDuration(MOTION.overlayInMs), easing: easeOut }}
					>
						{#if know === 'end'}
							{@render found(m.loan_found_rate(), percent(terms.ratePpm), m.loan_found_rate_info())}
						{:else}
							{@render found(
								m.loan_end_label(),
								formatMonthLabel(outlook.end.slice(0, 7), getLocale())
							)}
						{/if}
						{@render found(m.loan_found_interest(), amount(outlook.interestCents))}
						{#if start.day < today}
							{@render found(
								m.loan_left_today(),
								amount(outlook.leftCents),
								m.loan_renegotiated_info({ date: formatShortDate(start.day, getLocale()) })
							)}
						{/if}
					</dl>
				{/if}
			{/if}
		</div>
	</Collapsible>
	{#if opened && !open && kind === 'plan'}
		<input type="hidden" name="planFix" value={planSent.fix} />
		<input type="hidden" name="loanPayment" value={planEntry.payment} />
		<input type="hidden" name="planEnd" value={planEntry.end} />
		<input type="hidden" name="loanRate" value={planEntry.rate} />
	{:else if opened && !open}
		<input type="hidden" name="loanPayment" value={payment} />
		<input type="hidden" name="loanKnow" value={know} />
		<input type="hidden" name="loanEnd" value={end} />
		<input type="hidden" name="loanRate" value={rate} />
		<input type="hidden" name="loanNext" value={next} />
	{/if}
</div>
