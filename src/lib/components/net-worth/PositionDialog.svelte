<script lang="ts">
	import { untrack } from 'svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import { toInputValue, money, type Denomination } from '$lib/domain/money';
	import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
	import {
		MAX_POSITION_NAME_LENGTH,
		positionValueCents,
		QUANTITY,
		readTypedDecimal,
		toTypedDecimal,
		UNIT_PRICE,
		type Holding
	} from '$lib/domain/positions';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import { formatCents } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { hiddenField, inputBase } from '$lib/styles';
	import PositionWindow from './PositionWindow.svelte';

	/** One position, new or edited, and what is left in cash beside it. */
	let {
		position,
		otherCents,
		cashCents,
		seen,
		denomination,
		onClose
	}: {
		position: (Holding & { id: string; name: string; paidCents: number | null }) | null;
		/** What the other positions are worth. */
		otherCents: number;
		cashCents: number;
		seen: string;
		denomination: Denomination;
		onClose: () => void;
	} = $props();

	const locale = getLocale();
	// What the window opened on: the page behind can be read again while it is typed in.
	const opened = untrack(() => ({ position, otherCents, cashCents, seen }));
	const asTyped = (cents: number) =>
		toInputValue(money(cents, denomination.currency, denomination.exponent), locale);

	let name = $state(opened.position?.name ?? '');
	let quantity = $state(opened.position ? toTypedDecimal(opened.position.quantity, locale) : '');
	let price = $state(
		opened.position
			? toTypedDecimal(
					opened.position.price,
					locale,
					untrack(() => denomination.exponent)
				)
			: ''
	);
	const openedPaid = opened.position?.paidCents ?? null;
	const openedQuantity = opened.position?.quantity;
	const shownPaid = openedPaid === null ? '' : asTyped(openedPaid);
	let paid = $state(shownPaid);
	// What was paid is for the whole quantity: one that changes alone would show a false gain.
	const paidIsOld = $derived(
		shownPaid !== '' &&
			paid === shownPaid &&
			readTypedDecimal(quantity, locale, QUANTITY) !== openedQuantity
	);
	/** Null: it follows the position, until it is typed in. */
	let typedCash = $state<string | null>(null);

	const valueCents = $derived.by(() => {
		const held = readTypedDecimal(quantity, locale, QUANTITY);
		const each = readTypedDecimal(price, locale, UNIT_PRICE);
		return held === null || each === null
			? null
			: positionValueCents({ quantity: held, price: each }, denomination);
	});
	// A new position comes out of the cash, down to nothing: past that, the account was worth more
	// than its last balance said. An edited one leaves the cash as it is.
	const followingCash = $derived(
		opened.position || opened.cashCents <= 0
			? opened.cashCents
			: Math.max(0, opened.cashCents - (valueCents ?? 0))
	);
	const cash = $derived(typedCash ?? asTyped(followingCash));
	const worthCents = $derived.by(() => {
		const left = parseNetWorthBalanceCents(cash, denomination);
		return valueCents === null || left === null ? null : opened.otherCents + valueCents + left;
	});
	const label = 'text-xs font-medium text-zinc-600';
</script>

<PositionWindow
	action="?/savePosition"
	title={position ? m.positions_edit_title() : m.positions_new_title()}
	seen={opened.seen}
	{worthCents}
	{denomination}
	{onClose}
>
	{#if opened.position}
		<input type="hidden" name="id" value={opened.position.id} />
	{/if}
	<label class="block {label}">
		{m.positions_name()}
		<input
			type="text"
			name="name"
			class="mt-1.5 w-full {inputBase}"
			maxlength={MAX_POSITION_NAME_LENGTH}
			autocomplete="off"
			bind:value={name}
			required
		/>
	</label>
	<div class="grid grid-cols-2 gap-3">
		<label class="block min-w-0 {label}">
			{m.positions_quantity()}
			<input
				type="text"
				name="quantity"
				inputmode="decimal"
				autocomplete="off"
				class="mt-1.5 w-full text-right tabular-nums {inputBase} {amountsHidden()
					? hiddenField
					: ''}"
				bind:value={quantity}
				required
			/>
		</label>
		<MoneyInput
			name="price"
			label={m.positions_price()}
			labelClass={label}
			wrapperClass="min-w-0"
			bind:value={price}
			currency={denomination.currency}
		/>
	</div>
	<MoneyInput
		name="paid"
		label={m.positions_paid_total()}
		labelClass={label}
		bind:value={paid}
		currency={denomination.currency}
		required={false}
		hint={paidIsOld ? m.positions_paid_hint() : undefined}
	/>
	<div class="grid grid-cols-2 gap-3 border-t border-zinc-100 pt-4">
		<div class="min-w-0 {label}">
			{m.positions_value()}
			<output
				class="mt-1.5 flex h-11 items-center truncate text-sm font-semibold text-zinc-900 tabular-nums"
			>
				{valueCents === null ? '–' : formatCents(valueCents, locale, denomination)}
			</output>
		</div>
		<MoneyInput
			name="cash"
			label={position ? m.positions_cash() : m.positions_cash_left()}
			labelClass={label}
			wrapperClass="min-w-0"
			value={cash}
			oninput={(raw) => (typedCash = raw)}
			currency={denomination.currency}
			allowNegative
		/>
	</div>
</PositionWindow>
