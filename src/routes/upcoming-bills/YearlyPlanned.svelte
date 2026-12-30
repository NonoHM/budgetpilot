<script lang="ts">
	import { cardBase } from '$lib/styles';
	import { formatCents } from '$lib/domain/budget';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { baseDenomination } from '$lib/money/baseDenomination';
	import type { YearlyPaymentsView } from '$lib/server/scheduled/yearly';
	import Collapsible from '$lib/components/ui/Collapsible.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	/** What the declared yearly expenses cost a month, and behind it which ones (#1807). */
	let { planned, setAsideCents }: Pick<YearlyPaymentsView, 'planned' | 'setAsideCents'> = $props();

	// The amount is the point of the row: on a narrow phone it takes a line of its own, never « 44,… ».
	const NARROW =
		'max-[389px]:flex-wrap max-[389px]:py-1 max-[389px]:[&>button]:basis-full max-[389px]:[&>button]:justify-between';

	let open = $state(false);
	const amount = (cents: number) => formatCents(cents, getLocale(), baseDenomination());
</script>

{#if planned.length > 0}
	<section class="{cardBase} px-1 py-0.5" data-testid="yearly-planned">
		<Collapsible
			label={m.bills_yearly_heading()}
			value={m.bills_yearly_per_month({ amount: amount(setAsideCents) })}
			info={m.bills_yearly_info()}
			{open}
			class={NARROW}
			ontoggle={() => (open = !open)}
		>
			<ul class="px-3 pb-2">
				{#each planned as payment (payment.id)}
					<li class="flex min-h-12 items-center justify-between gap-4 text-sm">
						<span class="min-w-0">
							<span class="block truncate text-zinc-900">{payment.label}</span>
							<span class="block text-xs text-zinc-500">
								{formatShortDate(payment.nextDate, getLocale())}
							</span>
						</span>
						<span class="shrink-0 font-medium text-zinc-900 tabular-nums">
							{amount(payment.amountCents)}
						</span>
					</li>
				{/each}
			</ul>
		</Collapsible>
	</section>
{/if}
