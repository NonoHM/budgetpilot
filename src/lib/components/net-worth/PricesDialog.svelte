<script lang="ts">
	import { untrack } from 'svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import { money, toInputValue, type Denomination } from '$lib/domain/money';
	import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
	import {
		positionsBalanceCents,
		readTypedDecimal,
		toTypedDecimal,
		UNIT_PRICE,
		type Holding
	} from '$lib/domain/positions';
	import { formatHolding } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import PositionWindow from './PositionWindow.svelte';

	/** Every price and the cash in one window, or the cash alone. */
	let {
		positions,
		cashOnly = false,
		cashCents,
		seen,
		denomination,
		onClose
	}: {
		positions: (Holding & { id: string; name: string })[];
		cashOnly?: boolean;
		cashCents: number;
		seen: string;
		denomination: Denomination;
		onClose: () => void;
	} = $props();

	const locale = getLocale();
	// What the window opened on: the page behind can be read again while it is typed in.
	const opened = untrack(() => ({ positions, seen }));
	let prices = $state(
		opened.positions.map(({ price }) =>
			toTypedDecimal(
				price,
				locale,
				untrack(() => denomination.exponent)
			)
		)
	);
	let cash = $state(
		untrack(() =>
			toInputValue(money(cashCents, denomination.currency, denomination.exponent), locale)
		)
	);

	/** Alone, the window is already named after the cash. */
	const cashLabel = $derived(cashOnly ? m.positions_amount() : m.positions_cash());

	const worthCents = $derived.by(() => {
		const left = parseNetWorthBalanceCents(cash, denomination);
		const read = prices.map((price) => readTypedDecimal(price, locale, UNIT_PRICE));
		if (left === null || read.includes(null)) return null;
		const held = opened.positions.map((position, i) => ({ ...position, price: read[i]! }));
		return positionsBalanceCents(held, left, denomination);
	});
</script>

<PositionWindow
	action="?/updatePrices"
	title={cashOnly ? m.positions_cash() : m.positions_prices_title()}
	seen={opened.seen}
	{worthCents}
	{denomination}
	{onClose}
>
	{#if !cashOnly}
		<ul class="space-y-2">
			{#each opened.positions as position, i (position.id)}
				<li class="flex items-center justify-between gap-4">
					<div class="min-w-0 text-sm">
						<p class="line-clamp-2 font-medium wrap-anywhere text-zinc-900">{position.name}</p>
						<p class="mt-0.5 text-xs wrap-anywhere text-zinc-500 tabular-nums">
							{formatHolding(position, denomination)}
						</p>
					</div>
					<MoneyInput
						name="price:{position.id}"
						label={m.positions_price_of({ name: position.name })}
						labelHidden
						wrapperClass="w-32 shrink-0"
						bind:value={prices[i]}
						currency={denomination.currency}
					/>
				</li>
			{/each}
		</ul>
	{/if}
	<div
		class="flex items-center justify-between gap-4 {cashOnly
			? ''
			: 'border-t border-zinc-100 pt-4'}"
	>
		<span class="text-sm font-medium text-zinc-900" aria-hidden="true">{cashLabel}</span>
		<MoneyInput
			name="cash"
			label={cashLabel}
			labelHidden
			wrapperClass="w-32 shrink-0"
			bind:value={cash}
			currency={denomination.currency}
			allowNegative
		/>
	</div>
</PositionWindow>
