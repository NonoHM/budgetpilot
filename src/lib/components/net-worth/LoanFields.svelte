<script lang="ts">
	import { untrack } from 'svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Collapsible from '$lib/components/ui/Collapsible.svelte';
	import DateField from '$lib/components/ui/DateField.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { formatCents } from '$lib/domain/budget';
	import { loanSchedule, ratePpmFor } from '$lib/domain/loan';
	import type { Denomination } from '$lib/domain/money';
	import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { inputBase } from '$lib/styles';

	/** What repays a debt: the payment, and the end or the rate. The other one is calculated. */
	let {
		balance,
		denomination,
		values,
		detected,
		startOpen = false
	}: {
		/** The balance field as typed, which the preview reads. */
		balance: string;
		denomination: Denomination;
		values: { payment: string; end: string; rate: string; next: string; know: 'end' | 'rate' };
		detected?: { label: string; amountCents: number; input: string } | null;
		startOpen?: boolean;
	} = $props();

	let open = $state(untrack(() => startOpen));
	let payment = $state(untrack(() => values.payment));
	let know = $state<'end' | 'rate'>(untrack(() => values.know));
	let end = $state(untrack(() => values.end));
	let rate = $state(untrack(() => values.rate));
	const today = new Date().toISOString().slice(0, 10);

	const balanceCents = $derived(parseNetWorthBalanceCents(balance, denomination));
	const paymentCents = $derived(parseNetWorthBalanceCents(payment, denomination));
	const amount = (cents: number) => formatCents(cents, getLocale(), denomination);

	const found = $derived.by(() => {
		if (!balanceCents || !paymentCents) return null;
		const firstDueDate = know === 'end' ? `${today.slice(0, 8)}${end.slice(8, 10)}` : values.next;
		const typed = Math.round(Number(rate.replace(',', '.')) * 10_000);
		if (know === 'end' ? end === '' : rate === '' || Number.isNaN(typed)) return null;
		const ratePpm =
			know === 'end'
				? ratePpmFor(balanceCents, today, { paymentCents, firstDueDate }, end.slice(0, 7))
				: typed;
		const schedule =
			ratePpm === null
				? null
				: loanSchedule(balanceCents, today, { paymentCents, ratePpm, firstDueDate });
		if (ratePpm === null || !schedule) return 'never';
		return {
			ratePpm,
			end: schedule.at(-1)!.date,
			interestCents: schedule.reduce((sum, row) => sum + row.interestCents, 0)
		};
	});
	const summary = $derived(
		paymentCents ? m.loan_per_month({ amount: amount(paymentCents) }) : m.loan_none()
	);
	const percent = (ppm: number) =>
		(ppm / 1_000_000).toLocaleString(getLocale(), {
			style: 'percent',
			minimumFractionDigits: 2,
			maximumFractionDigits: 2
		});
	const longDate = (iso: string) =>
		new Date(`${iso}T00:00:00Z`).toLocaleDateString(getLocale(), {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		});
	const choice = (value: 'end' | 'rate') =>
		know === value
			? 'border-inverse bg-inverse text-on-inverse'
			: 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50';
</script>

<div class="rounded-xl border border-zinc-200">
	<Collapsible label={m.loan_section()} value={summary} {open} ontoggle={() => (open = !open)}>
		<div class="space-y-4 border-t border-zinc-100 px-3 pt-3 pb-4">
			<div>
				<MoneyInput
					name="loanPayment"
					label={m.loan_payment_label()}
					labelClass="text-xs font-medium text-zinc-600"
					bind:value={payment}
					currency={denomination.currency}
					allowZero={false}
				/>
				{#if detected && payment === ''}
					<div class="flex items-center justify-between gap-3 text-xs text-zinc-500">
						<span class="min-w-0 truncate">
							{m.loan_detected({ label: detected.label, amount: amount(detected.amountCents) })}
						</span>
						<TapLink class="shrink-0" onclick={() => (payment = detected.input)}>
							{m.loan_detected_use()}
						</TapLink>
					</div>
				{/if}
			</div>
			<div>
				<div class="text-xs font-medium text-zinc-600">{m.loan_know_label()}</div>
				<div class="mt-1.5 grid grid-cols-2 gap-2">
					{#each [{ value: 'end', label: m.loan_know_end() }, { value: 'rate', label: m.loan_know_rate() }] as const as option (option.value)}
						<button
							type="button"
							aria-pressed={know === option.value}
							class="min-h-11 rounded-xl border px-3 text-sm font-medium transition-colors {choice(
								option.value
							)}"
							onclick={() => (know = option.value)}
						>
							{option.label}
						</button>
					{/each}
				</div>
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
							inputmode="decimal"
							class="mt-1.5 w-full text-right tabular-nums {inputBase}"
							bind:value={rate}
						/>
					</label>
					<label class="block text-xs font-medium text-zinc-600">
						{m.loan_next_label()}
						<div class="mt-1.5"><DateField name="loanNext" value={values.next} /></div>
					</label>
				</div>
			{/if}
			{#if found === 'never'}
				<AlertBanner variant="error">
					{know === 'end' ? m.loan_error_end() : m.loan_error_rate()}
				</AlertBanner>
			{:else if found}
				<dl class="space-y-1 text-sm" aria-live="polite">
					<div class="flex min-h-8 items-center justify-between gap-3">
						<dt class="flex items-center text-zinc-600">
							{know === 'end' ? m.loan_found_rate() : m.loan_end_label()}
							{#if know === 'end'}<InfoTip text={m.loan_found_rate_info()} />{/if}
						</dt>
						<dd class="font-semibold text-zinc-900 tabular-nums">
							{know === 'end' ? percent(found.ratePpm) : longDate(found.end)}
						</dd>
					</div>
					<div class="flex min-h-8 items-center justify-between gap-3">
						<dt class="text-zinc-600">{m.loan_found_interest()}</dt>
						<dd class="font-semibold text-zinc-900 tabular-nums">{amount(found.interestCents)}</dd>
					</div>
				</dl>
			{/if}
		</div>
	</Collapsible>
</div>
