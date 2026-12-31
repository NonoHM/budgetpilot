<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import CurrencyPicker from '$lib/components/ui/CurrencyPicker.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { denominationOf } from '$lib/domain/currencies';
	import type { PriceSource, Quote } from '$lib/domain/priceSources';
	import { toInputValue, money, type Denomination } from '$lib/domain/money';
	import { parseNetWorthBalanceCents } from '$lib/domain/netWorth';
	import {
		accountPrice,
		convertPrice,
		isExchange,
		isShownPrice,
		keptExchange,
		MAX_POSITION_NAME_LENGTH,
		positionValueCents,
		QUANTITY,
		readTypedDecimal,
		shownPrice,
		toTypedDecimal,
		UNIT_PRICE,
		type Exchange,
		type FoundExchange,
		type Holding
	} from '$lib/domain/positions';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import { formatCents } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { hiddenField, inputBase } from '$lib/styles';
	import AutoPrice, { type FindPrice } from './AutoPrice.svelte';
	import PositionWindow from './PositionWindow.svelte';

	/** One position, new or edited, and what is left in cash beside it. */
	let {
		position,
		otherCents,
		cashCents,
		seen,
		denomination,
		exchanges,
		priceSources,
		findExchange,
		findPrice,
		onClose
	}: {
		position:
			| (Holding & {
					id: string;
					name: string;
					paidCents: number | null;
					pricedOn: string;
					priceSource?: string | null;
					priceCode?: string | null;
					priceIssue?: string | null;
			  })
			| null;
		/** What the other positions are worth. */
		otherCents: number;
		cashCents: number;
		seen: string;
		denomination: Denomination;
		/** Today's rates already read, by currency. */
		exchanges: Record<string, Exchange>;
		/** Those of another currency, or the one that has none. Null when they could not be asked. */
		findExchange: (currency: string) => Promise<FoundExchange | null>;
		/** Where a price can be read from, those an administrator turned on. */
		priceSources: PriceSource[];
		findPrice: FindPrice;
		onClose: () => void;
	} = $props();

	const locale = getLocale();
	// What the window opened on: the page behind can be read again while it is typed in.
	const opened = untrack(() => ({ position, otherCents, cashCents, seen }));
	const asTyped = (cents: number) =>
		toInputValue(money(cents, denomination.currency, denomination.exponent), locale);

	let name = $state(opened.position?.name ?? '');
	let quantity = $state(opened.position ? toTypedDecimal(opened.position.quantity, locale) : '');
	const account = untrack(() => denomination);
	const shown = opened.position && shownPrice(opened.position, account);
	const sources = untrack(() => priceSources);
	const openedSource = sources.find((on) => on === opened.position?.priceSource);
	/** The code its price is read by. A code of a source that is off is left as it is. */
	const openedCode = openedSource ? opened.position?.priceCode : null;
	let auto = $state(
		openedSource && openedCode && opened.position
			? {
					source: openedSource,
					code: openedCode,
					day: opened.position.pricedOn,
					issue: opened.position.priceIssue,
					/** Read in this window: only then is it sent, or a save would clear a warning. */
					read: false
				}
			: null
	);
	let finding = $state(false);
	const autoId = $props.id();
	let price = $state(shown ? toTypedDecimal(shown.price, locale, shown.denomination.exponent) : '');
	let currency = $state<string>(shown?.denomination.currency ?? account.currency);
	/** The choice of a currency, out of the way of those who need none. */
	let abroad = $state(untrack(() => currency !== account.currency));
	let found = $state<Record<string, FoundExchange | null>>(untrack(() => ({ ...exchanges })));
	const answer = $derived(currency === account.currency ? null : found[currency]);
	/** The same price, at today's rate. */
	let reprice = $state(false);
	const said = $derived(readTypedDecimal(price, locale, UNIT_PRICE));
	/** The position whose price is left as it was: at the rate of its day. */
	const kept = $derived(
		!reprice &&
			said !== null &&
			opened.position &&
			isShownPrice(opened.position, { price: said, currency }, account)
			? opened.position
			: null
	);
	const today = $derived(isExchange(answer) ? answer : null);
	const exchange = $derived((kept && keptExchange(kept)) ?? today);
	let chosen = untrack(() => currency);
	async function look(picked: string) {
		// The list empties when the same one is picked again: it stays, and is asked for again.
		const asked = picked || chosen;
		currency = chosen = asked;
		if (asked === account.currency || isExchange(found[asked])) return;
		delete found[asked];
		found[asked] = await findExchange(asked);
	}
	function take(source: PriceSource, code: string, quote: Quote) {
		const unit = denominationOf(quote.currency) ?? account;
		price = toTypedDecimal(quote.price, locale, unit.exponent);
		auto = { source, code, day: quote.day, issue: null, read: true };
		// Its day goes with the rate of today, the price unchanged or not.
		reprice = true;
		finding = false;
		void look(quote.currency);
	}
	let prices = $state<HTMLElement>();
	async function typeIt() {
		auto = null;
		reprice = false;
		finding = false;
		abroad = currency !== account.currency;
		await tick();
		prices?.querySelector<HTMLInputElement>('input[name="price"]')?.focus();
	}
	// The one it was typed in may have no rate any more.
	untrack(() => void look(currency));
	const asRate = (of: Exchange | null) => {
		const worth = of && convertPrice('1', of);
		return worth
			? new Intl.NumberFormat(locale, { maximumSignificantDigits: 6 }).format(Number(worth))
			: null;
	};
	const rate = $derived(asRate(exchange));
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
		const each =
			said === null ? null : accountPrice({ price: said, currency }, account, exchange, kept);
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

{#snippet rateLine()}
	<div class="mt-1 flex min-h-5 flex-wrap items-center gap-x-3 font-normal" aria-live="polite">
		{#if rate}
			<span class="text-zinc-500 tabular-nums">
				{m.positions_rate({ from: currency, rate, to: account.currency })}
			</span>
			{#if !auto && kept && today && asRate(today) !== rate}
				<TapLink class="-my-3" onclick={() => (reprice = true)}>
					{m.positions_rate_apply()}
				</TapLink>
			{/if}
		{:else if answer === null}
			<span class="text-rose-600">{m.positions_error_rate_unread()}</span>
			<TapLink class="-my-3" onclick={() => void look(currency)}>{m.common_retry()}</TapLink>
		{:else if answer && 'missing' in answer}
			<span class="text-rose-600">
				{m.positions_error_rate({ currency: answer.missing })}
			</span>
			<TapLink class="-my-3" href="{resolve('/settings/exchange-rates')}?currency={answer.missing}">
				{m.positions_rate_type()}
			</TapLink>
		{:else}
			<span class="text-zinc-400">{m.positions_rate_loading()}</span>
		{/if}
	</div>
{/snippet}

{#snippet autoLink()}
	<TapLink onclick={() => (finding = true)}>{m.price_auto()}</TapLink>
{/snippet}

<PositionWindow
	action="?/savePosition"
	title={position ? m.positions_edit_title() : m.positions_new_title()}
	seen={opened.seen}
	{worthCents}
	waiting={currency !== account.currency && !rate && answer === undefined}
	{denomination}
	{onClose}
>
	{#if opened.position}
		<input type="hidden" name="id" value={opened.position.id} />
		{#if reprice}<input type="hidden" name="reprice" value="1" />{/if}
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
	<div bind:this={prices} class="grid grid-cols-2 gap-3">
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
			{currency}
			softDisabled={auto !== null}
			aria-describedby={auto ? autoId : undefined}
		/>
	</div>
	{#if auto?.read}
		<input type="hidden" name="code" value={auto.code} />
		<input type="hidden" name="source" value={auto.source} />
		<input type="hidden" name="day" value={auto.day} />
	{:else if openedCode && !auto}
		<input type="hidden" name="code" value="" />
	{/if}
	{#if auto}<input type="hidden" name="currency" value={currency} />{/if}
	{#if auto || finding}
		<AutoPrice
			id={autoId}
			sources={auto ? [auto.source] : sources}
			code={auto?.code ?? null}
			day={auto?.day ?? null}
			issue={auto?.issue ?? null}
			ask={findPrice}
			onquote={take}
			onstop={typeIt}
		/>
	{/if}
	{#if auto}
		{#if currency !== account.currency}<div class={label}>{@render rateLine()}</div>{/if}
	{:else if abroad}
		<div class={label}>
			<p class="mb-1.5">{m.positions_currency()}</p>
			<CurrencyPicker
				name="currency"
				bind:value={currency}
				ariaLabel={m.positions_currency()}
				onValueChange={look}
			/>
			{#if currency !== account.currency}{@render rateLine()}{/if}
			{#if sources.length > 0 && !finding}{@render autoLink()}{/if}
		</div>
	{:else}
		<div class="-mt-2 flex flex-wrap justify-end gap-x-4">
			{#if sources.length > 0 && !finding}{@render autoLink()}{/if}
			{#if !finding}
				<TapLink onclick={() => (abroad = true)}>{m.positions_other_currency()}</TapLink>
			{/if}
		</div>
	{/if}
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
