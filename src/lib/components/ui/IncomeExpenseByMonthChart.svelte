<script lang="ts">
	import { formatCents, formatMoney } from '$lib/money/display';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import { money } from '$lib/domain/money';
	import type { MonthIncomeExpense } from '$lib/domain/incomeExpenseByMonth';
	import ChartCard from './ChartCard.svelte';
	import { textPx, widestEms } from '$lib/domain/textFit';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { resolve } from '$app/paths';
	import { baseDenomination } from '$lib/money/baseDenomination';

	let { months }: { months: MonthIncomeExpense[] } = $props();

	// #1451: every figure here is a total, in the member's base.
	const baseUnit = $derived(baseDenomination());

	// The app's own green and red (#2024). To a colour-blind eye they are 9.2 apart in the light theme
	// and 19.2 in the dark one (deutan ΔE), so the side of the month and the legend say it too.
	const INCOME_FILL = 'var(--role-positive)';
	const EXPENSE_FILL = 'var(--role-negative-solid)';
	const PLOT_TOP = 8;
	const AXIS_TEXT = 11;
	// Up to here an axis amount is written in full (« 100 000 € »), past it in short (« 1 M HUF »).
	const AXIS_ROOM = 58;
	const LIST_PREVIEW = 6;
	// Below this width a month is labelled by its initial, so all thirteen fit at 390 px (#1420: a
	// six-month window hid the months the caption sums). A month's slot is then under 24 px wide:
	// WCAG 2.5.8's equivalent-control exception holds, since the list below links every month.
	const NARROW = 560;

	// Drawn at the container's own pixel width, so text in the SVG renders at its true size and
	// each month label sits in its own slot; 640 until the first measure (server render).
	let measured = $state(0);
	const width = $derived(measured || 640);
	// Taller beside the month list on wide screens, so the two columns end together.
	const HEIGHT = $derived(width < 600 ? 200 : 260);
	const PLOT_BOTTOM = $derived(HEIGHT - 24);

	const whole = $derived(months.filter((month) => !month.partial));
	const hasData = $derived(months.some((month) => month.incomeCents > 0 || month.expenseCents > 0));
	const totals = $derived({
		income: whole.reduce((sum, month) => sum + month.incomeCents, 0),
		expense: whole.reduce((sum, month) => sum + month.expenseCents, 0),
		beyond: whole.filter((month) => month.expenseCents > month.incomeCents).length
	});

	/** Gridlines on a 1-2-5 step, so the top line sits just above the tallest bar and every label
	 *  is a round amount. */
	const scale = $derived.by(() => {
		const peak = Math.max(1, ...months.flatMap((month) => [month.incomeCents, month.expenseCents]));
		const raw = peak / 3;
		const magnitude = 10 ** Math.floor(Math.log10(raw));
		// Labels print whole units, so a step under one (100 cents) repeats the same label (#1420).
		const step = Math.max(
			100,
			([1, 2, 5, 10].find((factor) => factor * magnitude >= raw) ?? 10) * magnitude
		);
		const top = step * Math.ceil(peak / step);
		return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
	});
	const widestLabel = (labels: string[]) =>
		Math.max(0, ...labels.map((label) => textPx(label, AXIS_TEXT)));
	const axisLabels = $derived.by(() => {
		// Hidden, the lines stay and lose their amounts: dots on each would say nothing.
		if (amountsHidden()) return scale.ticks.map(() => '');
		const full = scale.ticks.map((tick) => wholeAmount(tick));
		return widestLabel(full) <= AXIS_ROOM
			? full
			: scale.ticks.map((tick) => wholeAmount(tick, true));
	});
	/** Room for the widest axis amount, so none is cut at the chart's edge (#1744). */
	const GUTTER = $derived(
		amountsHidden() ? 0 : Math.max(52, Math.ceil(widestLabel(axisLabels)) + 8)
	);
	const slot = $derived((width - GUTTER) / Math.max(1, months.length));
	const barWidth = $derived(Math.min(28, slot * 0.34));

	function y(cents: number): number {
		return PLOT_BOTTOM - ((PLOT_BOTTOM - PLOT_TOP) * cents) / scale.top;
	}

	/** A bar with rounded top corners, square on the baseline; nothing for a zero amount. */
	function bar(x: number, cents: number): string {
		const top = y(cents);
		if (PLOT_BOTTOM - top < 0.5) return '';
		const r = Math.min(3, (PLOT_BOTTOM - top) / 2, barWidth / 2);
		return `M${x},${PLOT_BOTTOM}V${top + r}Q${x},${top} ${x + r},${top}H${x + barWidth - r}Q${x + barWidth},${top} ${x + barWidth},${top + r}V${PLOT_BOTTOM}Z`;
	}

	function wholeAmount(cents: number, compact = false): string {
		return formatMoney(money(cents, baseUnit.currency, baseUnit.exponent), {
			locale: getLocale(),
			// A short amount keeps one decimal, or 1.5 M and 2 M would read the same.
			maximumFractionDigits: compact ? 1 : 0,
			compact
		});
	}

	function monthName(month: string, style: 'narrow' | 'short' | 'long'): string {
		return new Date(`${month}-01T00:00:00.000Z`).toLocaleDateString(getLocale(), {
			month: style,
			year: style === 'long' ? 'numeric' : undefined,
			timeZone: 'UTC'
		});
	}

	function monthHref(month: MonthIncomeExpense) {
		return resolve(`/transactions?from=${month.from}&to=${month.to}` as `/transactions?${string}`);
	}

	function barLabel(month: MonthIncomeExpense): string {
		const name = month.partial
			? `${monthName(month.month, 'long')} · ${m.reports_month_flow_in_progress()}`
			: monthName(month.month, 'long');
		return m.reports_month_flow_bar_label({
			month: name,
			income: formatCents(month.incomeCents, getLocale(), baseUnit),
			expense: formatCents(month.expenseCents, getLocale(), baseUnit)
		});
	}

	let activeIndex = $state<number | null>(null);
	const active = $derived(activeIndex === null ? null : months[activeIndex]);
	let expanded = $state(false);
	/** Past « 999 999,99 € » a row breaks where it means something: each amount on its own line. */
	const longRows = $derived(
		widestEms(
			months.flatMap((month) =>
				[month.incomeCents, month.expenseCents].map((cents) =>
					formatCents(cents, getLocale(), baseUnit)
				)
			)
		) > 7
	);
	const newestFirst = $derived([...months].reverse());
	const listed = $derived(expanded ? newestFirst : newestFirst.slice(0, LIST_PREVIEW));
</script>

<figure class="space-y-5">
	{#if !hasData}
		<p class="text-sm text-zinc-500">{m.reports_month_flow_empty()}</p>
	{:else}
		<figcaption class="max-w-prose text-sm text-zinc-600">
			{m.reports_month_flow_summary({
				income: formatCents(totals.income, getLocale(), baseUnit),
				expense: formatCents(totals.expense, getLocale(), baseUnit),
				count: String(totals.beyond)
			})}
		</figcaption>

		<div class="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
			<div>
				<div class="mb-2 flex gap-4 text-xs text-zinc-600" aria-hidden="true">
					<span class="inline-flex items-center gap-1.5">
						<span class="h-2.5 w-2.5 rounded-sm bg-positive"></span>
						{m.reports_kpi_income()}
					</span>
					<span class="inline-flex items-center gap-1.5">
						<span class="h-2.5 w-2.5 rounded-sm bg-negative-solid"></span>
						{m.reports_kpi_expense()}
					</span>
				</div>
				<div class="relative" bind:clientWidth={measured}>
					<svg class="block w-full" height={HEIGHT} viewBox="0 0 {width} {HEIGHT}" role="group">
						{#each scale.ticks as tick, tickIndex (tick)}
							<line
								x1={GUTTER}
								x2={width}
								y1={Math.round(y(tick)) + 0.5}
								y2={Math.round(y(tick)) + 0.5}
								stroke={tick === 0 ? 'var(--color-zinc-400)' : 'var(--color-zinc-100)'}
							/>
							<text
								x={GUTTER - 8}
								y={y(tick) + 4}
								text-anchor="end"
								font-size={AXIS_TEXT}
								fill="var(--color-zinc-500)"
								aria-hidden="true"
							>
								{axisLabels[tickIndex]}
							</text>
						{/each}
						{#each months as month, index (month.month)}
							{@const left = GUTTER + index * slot + (slot - 2 * barWidth - 3) / 2}
							<a
								href={monthHref(month)}
								aria-label={barLabel(month)}
								class="group outline-none"
								data-month-flow={month.month}
								onpointerenter={() => (activeIndex = index)}
								onpointerleave={() => (activeIndex = null)}
								onfocus={() => (activeIndex = index)}
								onblur={() => (activeIndex = null)}
							>
								<title>{barLabel(month)}</title>
								<rect
									x={GUTTER + index * slot + 1}
									y="1"
									width={slot - 2}
									height={HEIGHT - 2}
									rx="6"
									class="fill-transparent stroke-transparent group-hover:fill-zinc-50 group-focus-visible:stroke-zinc-900"
									stroke-width="2"
								/>
								<path
									d={bar(left, month.incomeCents)}
									fill={INCOME_FILL}
									fill-opacity={month.partial ? 0.4 : 1}
								/>
								<path
									d={bar(left + barWidth + 3, month.expenseCents)}
									fill={EXPENSE_FILL}
									fill-opacity={month.partial ? 0.4 : 1}
								/>
								<text
									x={GUTTER + index * slot + slot / 2}
									y={HEIGHT - 6}
									text-anchor="middle"
									font-size="11"
									class={month.partial ? 'fill-zinc-400' : 'fill-zinc-500'}
									aria-hidden="true"
								>
									{monthName(month.month, width < NARROW ? 'narrow' : 'short')}
								</text>
							</a>
						{/each}
					</svg>
					{#if active && activeIndex !== null}
						{@const middle = GUTTER + (activeIndex + 0.5) * slot}
						{@const firstHalf = activeIndex < months.length / 2}
						<!-- Right of its month in the first half, left of it in the second. -->
						<ChartCard
							at={firstHalf ? middle - 12 : middle + 12}
							room={width}
							align={firstHalf ? 'start' : 'end'}
						>
							<div class="font-semibold text-zinc-900">
								{monthName(
									active.month,
									'long'
								)}{#if active.partial}{` · ${m.reports_month_flow_in_progress()}`}{/if}
							</div>
							<div class="mt-1 text-zinc-600 tabular-nums">
								{m.reports_kpi_income()}
								<span class="text-zinc-900">
									{formatCents(active.incomeCents, getLocale(), baseUnit)}
								</span>
							</div>
							<div class="text-zinc-600 tabular-nums">
								{m.reports_kpi_expense()}
								<span class="text-zinc-900">
									{formatCents(active.expenseCents, getLocale(), baseUnit)}
								</span>
							</div>
						</ChartCard>
					{/if}
				</div>
			</div>

			<div>
				<ul class="divide-y divide-zinc-100">
					{#each listed as month (month.month)}
						{@const difference = month.incomeCents - month.expenseCents}
						<li
							class="flex items-start justify-between gap-x-4 py-2.5 {longRows ? 'flex-wrap' : ''}"
							data-month-row={month.month}
						>
							<div class="min-w-0">
								<a
									href={monthHref(month)}
									class="text-sm font-medium text-zinc-900 underline-offset-2 hover:underline"
								>
									{monthName(month.month, 'long')}
								</a>{#if month.partial}<span class="text-xs text-zinc-500">
										{` · ${m.reports_month_flow_in_progress()}`}
									</span>{/if}
								<div class="mt-0.5 text-xs text-zinc-500 tabular-nums">
									{m.reports_kpi_income()}
									{formatCents(month.incomeCents, getLocale(), baseUnit)}{#if longRows}<br
										/>{m.reports_kpi_expense()}{:else}{` · ${m.reports_kpi_expense()}`}{/if}
									{formatCents(month.expenseCents, getLocale(), baseUnit)}
								</div>
							</div>
							<div
								class="shrink-0 text-sm font-semibold tabular-nums {difference < 0
									? 'text-negative'
									: difference > 0
										? 'text-positive'
										: 'text-zinc-500'}"
							>
								{formatCents(difference, getLocale(), baseUnit, 'exceptZero')}
							</div>
						</li>
					{/each}
				</ul>
				{#if months.length > LIST_PREVIEW}
					<button
						type="button"
						class="mt-1 min-h-11 text-sm font-medium text-zinc-700 underline-offset-2 hover:underline"
						aria-expanded={expanded}
						onclick={() => (expanded = !expanded)}
					>
						{expanded ? m.reports_month_flow_show_fewer() : m.reports_month_flow_show_all()}
					</button>
				{/if}
			</div>
		</div>
	{/if}
</figure>
