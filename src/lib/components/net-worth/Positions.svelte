<script lang="ts">
	import Button from '$lib/components/Button.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import DataTable, { type DataColumn } from '$lib/components/ui/DataTable.svelte';
	import HeroFigures from '$lib/components/ui/HeroFigures.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import OutcomeList from '$lib/components/ui/OutcomeList.svelte';
	import RowActions from '$lib/components/ui/RowActions.svelte';
	import RowMenu from '$lib/components/ui/RowMenu.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { money, toInputValue, type Denomination } from '$lib/domain/money';
	import {
		gainOf,
		type Exchange,
		type FoundExchange,
		type Gain,
		type Holding
	} from '$lib/domain/positions';
	import { CRYPTO_SOURCE, type PriceSource } from '$lib/domain/priceSources';
	import { enhance } from '$lib/forms/enhance';
	import { formatCents, formatChangePercent, formatHolding } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { cardBase, sectionTitle } from '$lib/styles';
	import GainText from './GainText.svelte';
	import type { FindPrice } from './AutoPrice.svelte';
	import PositionDialog from './PositionDialog.svelte';
	import { submitting } from './positionForm.svelte';
	import { priceIssueText } from './priceText';
	import PoweredByCoinGecko from './PoweredByCoinGecko.svelte';
	import PricesDialog from './PricesDialog.svelte';

	type Position = Holding & {
		id: string;
		name: string;
		pricedOn: string;
		valueCents: number;
		paidCents: number | null;
		priceSource?: string | null;
		priceCode?: string | null;
		priceIssue?: string | null;
	};

	/** What an investment account holds (#1460): its positions, then its cash, which add up to it. */
	let {
		denomination,
		holdings,
		priceSources = [],
		findExchange,
		findPrice = async () => null
	}: {
		denomination: Denomination;
		holdings: {
			positions: Position[];
			cashCents: number | null;
			balanceCents: number;
			gapCents: number;
			seen: string;
			exchanges: Record<string, Exchange>;
		};
		/** Today's rates for a price in another currency, or the currency that has none. */
		findExchange: (currency: string) => Promise<FoundExchange | null>;
		/** Where prices are read from, when an administrator turned it on. */
		priceSources?: PriceSource[];
		findPrice?: FindPrice;
	} = $props();

	type Row = {
		id: string;
		name: string;
		valueCents: number;
		gain: Gain | null;
		position: Position | null;
	};

	const { positions, balanceCents, gapCents, seen, exchanges } = $derived(holdings);
	/** Read from a source in force: nobody types it. */
	const isRead = (position: Position) =>
		priceSources.some((source) => source === position.priceSource);
	const typed = $derived(positions.filter((position) => !isRead(position)));
	/** Before the first position, the whole balance. */
	const cashCents = $derived(holdings.cashCents ?? balanceCents);
	const rows = $derived<Row[]>([
		...positions.map((position) => ({
			...position,
			gain: gainOf([position], denomination),
			position
		})),
		{ id: 'cash', name: m.positions_cash(), valueCents: cashCents, gain: null, position: null }
	]);
	const gain = $derived(gainOf(positions, denomination));
	const figures = $derived.by(() => {
		if (!gain) return [];
		const percent = formatChangePercent(gain.cents, gain.paidCents);
		return [
			{
				label: percent ? m.positions_gain_percent({ percent }) : m.positions_gain(),
				cents: gain.cents,
				tone: gain.cents > 0 ? ('in' as const) : gain.cents < 0 ? ('out' as const) : undefined,
				note:
					gain.counted < gain.of
						? m.positions_gain_partial({ counted: gain.counted, of: gain.of })
						: undefined
			},
			{ label: m.positions_paid(), cents: gain.paidCents }
		];
	});
	const pricedOn = $derived(positions.map((position) => position.pricedOn).sort()[0]);
	const amount = (cents: number, sign: 'auto' | 'exceptZero' = 'auto') =>
		formatCents(cents, getLocale(), denomination, sign);

	let dialog = $state<
		| { kind: 'position'; position: Position | null }
		| { kind: 'prices' | 'cash' }
		| { kind: 'remove'; position: Position }
		| null
	>(null);
	const close = () => (dialog = null);
	const removal = submitting(close);

	const actionsOf = ({ position }: Row) =>
		position
			? {
					edit: () => (dialog = { kind: 'position', position }),
					remove: () => (dialog = { kind: 'remove', position })
				}
			: { edit: () => (dialog = { kind: 'cash' }), remove: null };
</script>

{#snippet nameCell(row: Row)}
	<p class="line-clamp-2 text-sm font-medium wrap-anywhere text-zinc-900">{row.name}</p>
	{#if row.position}
		<p class="mt-0.5 text-xs wrap-anywhere text-zinc-500 tabular-nums">
			{formatHolding(row.position, denomination)}
		</p>
		{@const issue = isRead(row.position) ? priceIssueText(row.position.priceIssue) : null}
		{#if issue}<p class="mt-0.5 text-xs text-amber-700">{issue.short()}</p>{/if}
	{/if}
{/snippet}
{#snippet valueCell(row: Row)}
	<span class="text-sm font-semibold whitespace-nowrap text-zinc-900 tabular-nums">
		{amount(row.valueCents)}
	</span>
{/snippet}
{#snippet gainCell(row: Row)}
	{#if row.gain}<GainText gain={row.gain} {denomination} />{/if}
{/snippet}
{#snippet actionsCell(row: Row)}
	{@const { edit, remove } = actionsOf(row)}
	<RowActions
		name={row.name}
		actions={[
			{ label: m.common_edit(), icon: 'edit', onSelect: edit },
			...(remove ? [{ label: m.common_delete(), icon: 'delete' as const, onSelect: remove }] : [])
		]}
	/>
{/snippet}

<div class="@container">
	<HeroFigures
		{denomination}
		lead={{ label: m.positions_value(), cents: balanceCents }}
		{figures}
	/>
	{#if pricedOn}
		<div class="mt-1 flex min-h-11 items-center px-5 text-xs text-zinc-500 @[52rem]:px-8">
			{m.positions_prices_day({ date: formatShortDate(pricedOn, getLocale()) })}
			<InfoTip text={gain ? m.positions_gain_info() : m.positions_prices_info()} />
			{#if typed.length > 0}
				<TapLink class="ml-auto whitespace-nowrap" onclick={() => (dialog = { kind: 'prices' })}>
					{m.positions_update()}
				</TapLink>
			{/if}
		</div>
	{/if}
</div>

<div class={cardBase}>
	<div class="flex items-center gap-1 px-5 pt-4 pb-3 lg:px-4">
		<h2 class={sectionTitle}>{m.positions_heading()}</h2>
		{#if !pricedOn}<InfoTip text={m.positions_add_info()} />{/if}
		<Button
			size="sm"
			variant="secondary"
			class="ml-auto min-h-11 lg:min-h-0"
			onclick={() => (dialog = { kind: 'position', position: null })}
		>
			{m.positions_add()}
		</Button>
	</div>
	<ul class="lg:hidden">
		{#each rows as row (row.id)}
			{@const { edit, remove } = actionsOf(row)}
			<li class="flex min-h-16 items-center gap-1 border-t border-zinc-100 py-2 pr-1 pl-5">
				<div class="min-w-0 flex-1">{@render nameCell(row)}</div>
				<div class="shrink-0 pl-3 text-right">
					{@render valueCell(row)}
					<div class="mt-0.5 text-xs empty:hidden">{@render gainCell(row)}</div>
				</div>
				<RowMenu
					label={m.common_actions_for({ name: row.name })}
					items={[
						{ label: m.common_edit(), onSelect: edit },
						...(remove ? [{ label: m.common_delete(), danger: true, onSelect: remove }] : [])
					]}
				/>
			</li>
		{/each}
	</ul>
	<div class="hidden lg:block">
		<DataTable
			{rows}
			columns={[
				{ key: 'name', label: m.positions_name(), cell: nameCell },
				{
					key: 'value',
					label: m.positions_value(),
					cell: valueCell,
					width: gain ? 'w-36' : 'w-52',
					end: true
				},
				...(gain
					? [{ key: 'gain', label: m.positions_gain(), cell: gainCell, width: 'w-56', end: true }]
					: []),
				{
					key: 'actions',
					label: m.positions_table_actions(),
					cell: actionsCell,
					width: 'w-32',
					titleHidden: true
				}
			] satisfies DataColumn<Row>[]}
		/>
	</div>
	{#if gapCents !== 0}
		<div
			class="flex items-center gap-1 border-t border-zinc-100 py-1 pr-5 pl-5 text-sm text-amber-700 lg:px-4"
		>
			{m.positions_gap()}
			<InfoTip text={m.positions_gap_info()} />
			<span class="ml-auto font-semibold whitespace-nowrap tabular-nums">
				{amount(gapCents, 'exceptZero')}
			</span>
		</div>
	{/if}
</div>
{#if positions.some((position) => position.priceSource === CRYPTO_SOURCE)}
	<PoweredByCoinGecko class="px-5 lg:px-4" />
{/if}

{#if dialog?.kind === 'position'}
	<PositionDialog
		position={dialog.position}
		otherCents={positions.reduce((sum, { valueCents }) => sum + valueCents, 0) -
			(dialog.position?.valueCents ?? 0)}
		{cashCents}
		{seen}
		{denomination}
		{exchanges}
		{priceSources}
		{findExchange}
		{findPrice}
		onClose={close}
	/>
{:else if dialog?.kind === 'prices' || dialog?.kind === 'cash'}
	<PricesDialog
		{positions}
		typed={typed.map(({ id }) => id)}
		cashOnly={dialog.kind === 'cash'}
		{cashCents}
		{seen}
		{denomination}
		{exchanges}
		onClose={close}
	/>
{:else if dialog?.kind === 'remove'}
	{@const { position } = dialog}
	<form method="POST" action="?/removePosition" use:enhance={removal.submit}>
		<input type="hidden" name="id" value={position.id} />
		<input type="hidden" name="seen" value={seen} />
		<input
			type="hidden"
			name="cash"
			value={toInputValue(
				money(cashCents + position.valueCents, denomination.currency, denomination.exponent),
				getLocale()
			)}
		/>
		<ConfirmDialog
			open
			title={m.positions_delete_title({ name: position.name })}
			confirmLabel={m.common_delete()}
			tone="danger"
			confirmLoading={removal.busy}
			onClose={close}
		>
			<OutcomeList
				rows={[
					{
						what: m.positions_account_value(),
						becomes: gapCents === 0 ? m.positions_unchanged() : amount(balanceCents - gapCents)
					},
					{ what: m.positions_cash(), becomes: amount(position.valueCents, 'exceptZero') }
				]}
			/>
			{#if removal.error}
				<AlertBanner variant="error" class="mt-2">{removal.error}</AlertBanner>
			{/if}
		</ConfirmDialog>
	</form>
{/if}
