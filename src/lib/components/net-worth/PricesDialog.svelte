<script lang="ts">
	import { untrack } from 'svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import { money, toInputValue, type Denomination } from '$lib/domain/money';
	import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
	import {
		accountPrice,
		positionsBalanceCents,
		readTypedDecimal,
		shownPrice,
		toTypedDecimal,
		UNIT_PRICE,
		type Exchange,
		type Holding
	} from '$lib/domain/positions';
	import { formatHolding } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import PositionWindow from './PositionWindow.svelte';

	/** Every price and the cash in one window, or the cash alone. */
	let {
		positions,
		typed,
		cashOnly = false,
		cashCents,
		seen,
		denomination,
		exchanges,
		onClose
	}: {
		positions: (Holding & { id: string; name: string })[];
		/** The ones whose price is typed. The others are read from a source, and only add up here. */
		typed: string[];
		cashOnly?: boolean;
		cashCents: number;
		seen: string;
		denomination: Denomination;
		/** Today's rates of the currencies the prices are in. */
		exchanges: Record<string, Exchange>;
		onClose: () => void;
	} = $props();

	const locale = getLocale();
	// What the window opened on: the page behind can be read again while it is typed in.
	const opened = untrack(() => ({ positions, typed, seen }));
	const account = untrack(() => denomination);
	const shown = opened.positions.map((position) => shownPrice(position, account));
	let prices = $state(
		shown.map(({ price, denomination: { exponent } }) => toTypedDecimal(price, locale, exponent))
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
		const read = prices.map((typed, i) => {
			const price = readTypedDecimal(typed, locale, UNIT_PRICE);
			const { currency } = shown[i].denomination;
			return price === null
				? null
				: accountPrice({ price, currency }, account, exchanges[currency], opened.positions[i]);
		});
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
				{#if opened.typed.includes(position.id)}<li class="flex items-center justify-between gap-4">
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
							currency={shown[i].denomination.currency}
						/>
					</li>{/if}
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
