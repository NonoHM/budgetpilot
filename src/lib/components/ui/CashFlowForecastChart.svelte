<script lang="ts">
	import { formatBalanceRange, formatCents } from '$lib/money/display';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import { keepInside } from '$lib/domain/textFit';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { FlowCadence } from '$lib/domain/forecast';
	import { baseDenomination } from '$lib/money/baseDenomination';

	interface ForecastEvent {
		amountCents: number;
		label: string;
		cadence: FlowCadence;
	}

	interface ForecastDay {
		date: string;
		balanceCents: number;
		events: ForecastEvent[];
	}

	let {
		days,
		todayIndex,
		hasBalanceAnchor,
		range = null
	}: {
		days: ForecastDay[];
		todayIndex: number;
		hasBalanceAnchor: boolean;
		/** The bounds of each day from today on (#1194), or none. */
		range?: { lowCents: readonly number[]; highCents: readonly number[] } | null;
	} = $props();

	// #1451: every figure here is a total, in the member's base.
	const baseUnit = $derived(baseDenomination());

	// Drawn at the box's own size: a fixed 600 x 160 shrank to 84 px high on a phone, its lines and
	// dots with it. The box is sized by CSS, so the page does not move once it is measured.
	let chartWidth = $state(0);
	let chartHeight = $state(0);
	const WIDTH = $derived(chartWidth || 600);
	const HEIGHT = $derived(chartHeight || 160);
	const PADDING = 8;
	const LABEL_MARGIN = 14;

	// Strictly monochrome black/zinc/white per the design decision: a projected flow is neither a
	// gain nor a loss until it's realized, so the SVG trace itself never carries the app's
	// emerald/rose monetary convention — only the numeric KPI labels around the chart do (see the
	// dashboard/reports callers).
	const REALIZED_COLOR = 'var(--color-zinc-900)'; // zinc-900
	const PROJECTED_MARKER_STROKE = 'var(--color-zinc-400)'; // zinc-400
	const TODAY_LINE_COLOR = 'var(--color-zinc-300)'; // zinc-300

	// Unique per chart instance so several charts on the same page (e.g. dashboard + reports) never
	// collide on the same SVG def id — same pattern as NetWorthChart's gradientId.
	const areaGradientId = `cash-flow-forecast-area-${crypto.randomUUID().slice(0, 8)}`;
	const projectedFadeMaskId = `cash-flow-forecast-projected-fade-${crypto.randomUUID().slice(0, 8)}`;

	function formatFullDate(date: string): string {
		return formatShortDate(date, getLocale());
	}

	// Keeps the accessible name (aria-label/title) in sync with the visual "Aujourd'hui" pin, which
	// also special-cases the today index instead of its date — a screen-reader user must get the
	// same framing for the single most important point on the chart.
	function pointDateLabel(index: number, date: string): string {
		return index === todayIndex ? m.forecast_chart_today_label() : formatFullDate(date);
	}

	function pointStatusLabel(index: number): string {
		return index <= todayIndex
			? m.forecast_chart_status_realized()
			: m.forecast_chart_status_projected();
	}

	// Index-proportional spacing is equivalent to time-proportional here: the ledger is a dense
	// daily series (unlike NetWorthChart's irregular snapshots), so consecutive points are always
	// exactly 1 day apart.
	const points = $derived.by(() => {
		if (days.length === 0) return [];
		const balances = days.map((day) => day.balanceCents);
		const min = Math.min(...balances, ...(range?.lowCents ?? []), 0);
		const max = Math.max(...balances, ...(range?.highCents ?? []), 0);
		const span = max - min || 1;
		const top = PADDING + LABEL_MARGIN;
		const bottom = HEIGHT - PADDING - LABEL_MARGIN;

		return days.map((day, index) => {
			const x =
				days.length === 1
					? WIDTH / 2
					: PADDING + (index / (days.length - 1)) * (WIDTH - PADDING * 2);
			const yOf = (cents: number) => bottom - ((cents - min) / span) * (bottom - top);
			const lowCents = range?.lowCents[index - todayIndex];
			const highCents = range?.highCents[index - todayIndex];
			return {
				x,
				y: yOf(day.balanceCents),
				date: day.date,
				balanceCents: day.balanceCents,
				events: day.events,
				// Today is known, and a day where both bounds meet has no range to tell.
				bounds:
					lowCents === undefined || highCents === undefined || lowCents === highCents
						? null
						: { lowCents, highCents, lowY: yOf(lowCents), highY: yOf(highCents) }
			};
		});
	});

	// Clamped defensively — todayIndex always comes from the server-computed ledger (never
	// re-derived from dates here), but a clamp keeps a single out-of-range value from breaking the
	// whole chart instead of just the boundary it describes.
	const clampedTodayIndex = $derived(
		Math.min(Math.max(todayIndex, 0), Math.max(points.length - 1, 0))
	);

	// Only "today" (the realized/projected boundary), event days, and the final projected day get a
	// visible marker + are keyboard-reachable — every other day is purely part of the line
	// (selective direct labels, not a number on every point; also avoids up to ~90 tab stops on a
	// 3-month horizon).
	const markerIndexes = $derived.by(() => {
		// Local scratch value, built and discarded within this computation; never stored as reactive state.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const indexes = new Set<number>([clampedTodayIndex, points.length - 1]);
		points.forEach((point, index) => {
			if (point.events.length > 0) indexes.add(index);
		});
		return [...indexes].filter((index) => index >= 0).sort((a, b) => a - b);
	});

	function buildPath(pts: { x: number; y: number }[]): string {
		return pts.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x},${point.y}`).join(' ');
	}
	function buildArea(pts: { x: number; y: number }[]): string {
		if (pts.length < 2) return '';
		return `${buildPath(pts)} L${pts[pts.length - 1].x},${HEIGHT} L${pts[0].x},${HEIGHT} Z`;
	}

	// Solid for the realized portion (up to and including "today"), dashed for the projected
	// portion (from "today" onward) — sharing the today point between both slices keeps the two
	// strokes visually joined, with no gap at the boundary.
	const realizedPoints = $derived(points.slice(0, clampedTodayIndex + 1));
	const projectedPoints = $derived(points.slice(clampedTodayIndex));

	const realizedLinePath = $derived(buildPath(realizedPoints));
	const projectedLinePath = $derived(buildPath(projectedPoints));
	const realizedAreaPath = $derived(buildArea(realizedPoints));
	const projectedAreaPath = $derived(buildArea(projectedPoints));
	const rangePath = $derived.by(() => {
		if (!range) return '';
		const upper = projectedPoints.map(({ x, y, bounds }) => ({ x, y: bounds?.highY ?? y }));
		const lower = projectedPoints.map(({ x, y, bounds }) => ({ x, y: bounds?.lowY ?? y }));
		return `${buildPath([...upper, ...lower.reverse()])} Z`;
	});
	const rangeText = (bounds: { lowCents: number; highCents: number }) =>
		m.bills_amount_range(
			formatBalanceRange(bounds.lowCents, bounds.highCents, getLocale(), baseUnit)
		);

	const todayX = $derived(points[clampedTodayIndex]?.x ?? 0);
	const horizonEndX = $derived(points[points.length - 1]?.x ?? WIDTH - PADDING);

	let activeIndex = $state<number | null>(null);
	const activePoint = $derived(activeIndex !== null ? (points[activeIndex] ?? null) : null);

	function selectPoint(index: number): void {
		activeIndex = index;
	}
	function dismissActivePoint(): void {
		activeIndex = null;
	}
	function handlePointerEnter(index: number, event: PointerEvent): void {
		if (event.pointerType === 'mouse') activeIndex = index;
	}
	function handlePointerLeave(event: PointerEvent): void {
		if (event.pointerType === 'mouse') dismissActivePoint();
	}
	function handleWindowClick(event: MouseEvent): void {
		const target = event.target as Element | null;
		if (target?.closest('[data-forecast-chart]')) return;
		dismissActivePoint();
	}

	/** A finger reads the nearest day, any day: no dot a few pixels wide to aim at. */
	function readUnderFinger(event: PointerEvent & { currentTarget: SVGSVGElement }): void {
		if (event.pointerType !== 'touch') return;
		const box = event.currentTarget.getBoundingClientRect();
		const share = (event.clientX - box.left - PADDING) / (box.width - PADDING * 2);
		activeIndex = Math.round(Math.min(Math.max(share, 0), 1) * (points.length - 1));
	}

	function labelAnchor(x: number): 'start' | 'middle' | 'end' {
		if (x < 60) return 'start';
		if (x > WIDTH - 60) return 'end';
		return 'middle';
	}

	let cardWidth = $state(0);
	/** Beside its point, and always on the chart, however long the amount is (#1744). */
	const cardLeft = $derived.by(() => {
		if (!activePoint) return 0;
		const x = (activePoint.x / WIDTH) * chartWidth;
		const anchor = labelAnchor(activePoint.x);
		const shift = anchor === 'start' ? 0 : anchor === 'end' ? cardWidth : cardWidth / 2;
		return keepInside(x - shift, cardWidth, chartWidth);
	});

	const activeCardTransform = $derived.by(() => {
		if (!activePoint) return '';
		const showAbove = activePoint.y > PADDING + LABEL_MARGIN + 20;
		const translateY = showAbove ? 'calc(-100% - 10px)' : '10px';
		return `translateY(${translateY})`;
	});
</script>

<svelte:window onclick={handleWindowClick} />

{#if points.length === 0}
	<p class="text-sm text-zinc-500">{m.forecast_chart_empty()}</p>
{:else}
	{#if !hasBalanceAnchor}
		<p class="mb-2 text-xs text-zinc-500">{m.forecast_chart_relative_caption()}</p>
	{/if}
	<!-- A phone gives the curve the height of the net worth one, a computer its width's share, 160 px at least. -->
	<div
		class="relative h-56 w-full lg:aspect-[15/4] lg:h-auto lg:min-h-40"
		data-forecast-chart
		bind:clientWidth={chartWidth}
		bind:clientHeight={chartHeight}
	>
		<!-- `touch-pan-y`: a vertical move still scrolls the page. -->
		<svg
			class="absolute inset-0 h-full w-full touch-pan-y"
			preserveAspectRatio="none"
			onpointerdown={readUnderFinger}
			onpointermove={readUnderFinger}
			viewBox="0 0 {WIDTH} {HEIGHT}"
			role="img"
			aria-label={m.forecast_chart_caption()}
		>
			<defs>
				<linearGradient id={areaGradientId} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" stop-color={REALIZED_COLOR} stop-opacity="0.12" />
					<stop offset="100%" stop-color={REALIZED_COLOR} stop-opacity="0" />
				</linearGradient>
				<!-- Luminance mask: white = fully visible, black = fully transparent. Combined
				     (multiplied) with the vertical area gradient above, this fades the projected fill
				     both top-to-bottom (like the realized portion) AND left-to-right toward the end of
				     the horizon — "less certain the further out we project" — without ever tinting the
				     fill itself (still REALIZED_COLOR, monochrome). -->
				<linearGradient
					id={projectedFadeMaskId}
					x1={todayX}
					y1="0"
					x2={horizonEndX}
					y2="0"
					gradientUnits="userSpaceOnUse"
				>
					<stop offset="0%" stop-color="var(--color-white)" />
					<stop offset="100%" stop-color="black" />
				</linearGradient>
				<mask
					id="{projectedFadeMaskId}-mask"
					maskUnits="userSpaceOnUse"
					x="0"
					y="0"
					width={WIDTH}
					height={HEIGHT}
				>
					<rect x="0" y="0" width={WIDTH} height={HEIGHT} fill="url(#{projectedFadeMaskId})" />
				</mask>
			</defs>
			<path d={realizedAreaPath} fill="url(#{areaGradientId})" stroke="none" />
			{#if range}
				<path d={rangePath} data-forecast-range fill={REALIZED_COLOR} fill-opacity="0.14" />
			{:else}
				<path
					d={projectedAreaPath}
					fill="url(#{areaGradientId})"
					stroke="none"
					mask="url(#{projectedFadeMaskId}-mask)"
				/>
			{/if}
			<line
				x1={todayX}
				y1={PADDING}
				x2={todayX}
				y2={HEIGHT - PADDING}
				stroke={TODAY_LINE_COLOR}
				stroke-width="1"
				stroke-dasharray="2 3"
			/>
			{#if activePoint}
				<line
					x1={activePoint.x}
					x2={activePoint.x}
					y1={PADDING + LABEL_MARGIN}
					y2={HEIGHT}
					stroke={TODAY_LINE_COLOR}
				/>
			{/if}
			<path d={realizedLinePath} fill="none" stroke={REALIZED_COLOR} stroke-width="2" />
			<path
				d={projectedLinePath}
				fill="none"
				stroke={REALIZED_COLOR}
				stroke-opacity="0.55"
				stroke-width="2"
				stroke-dasharray="5 4"
			/>
			{#each markerIndexes as index (points[index].date)}
				{@const point = points[index]}
				{@const isBoundaryMarker = index === clampedTodayIndex || index === points.length - 1}
				<g
					role="button"
					tabindex="0"
					data-forecast-point
					aria-label={`${pointDateLabel(index, point.date)} · ${formatCents(point.balanceCents, getLocale(), baseUnit)}${point.bounds ? ` · ${rangeText(point.bounds)}` : ''}${point.events.length > 0 ? ` · ${point.events.map((e) => e.label).join(', ')}` : ''}`}
					onpointerenter={(event) => handlePointerEnter(index, event)}
					onpointerleave={handlePointerLeave}
					onclick={(event) => {
						event.stopPropagation();
						selectPoint(index);
					}}
					onkeydown={(event) => {
						if (event.key === 'Enter' || event.key === ' ') {
							event.preventDefault();
							event.stopPropagation();
							selectPoint(index);
						}
					}}
					class="cursor-pointer"
				>
					<circle cx={point.x} cy={point.y} r="12" fill="transparent" />
					<circle
						cx={point.x}
						cy={point.y}
						r={activeIndex === index ? 5 : isBoundaryMarker ? 4.5 : 3.5}
						fill={isBoundaryMarker ? REALIZED_COLOR : 'var(--color-white)'}
						stroke={isBoundaryMarker ? REALIZED_COLOR : PROJECTED_MARKER_STROKE}
						stroke-width="1.5"
					>
						<title>
							{pointDateLabel(index, point.date)} · {formatCents(
								point.balanceCents,
								getLocale(),
								baseUnit
							)}
						</title>
					</circle>
				</g>
			{/each}
			{#if activePoint && activeIndex !== null && !markerIndexes.includes(activeIndex)}
				<circle
					cx={activePoint.x}
					cy={activePoint.y}
					r="5"
					fill={REALIZED_COLOR}
					class="pointer-events-none"
				/>
			{/if}
		</svg>
		<div
			class="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-full bg-inverse px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-on-inverse"
			style:left="{(todayX / WIDTH) * 100}%"
		>
			{m.forecast_chart_today_label()}
		</div>
		{#if activePoint}
			<div
				data-forecast-card
				class="pointer-events-none absolute z-10 max-w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs whitespace-nowrap shadow-sm"
				bind:offsetWidth={cardWidth}
				style:left="{cardLeft}px"
				style:top="{(activePoint.y / HEIGHT) * 100}%"
				style:transform={activeCardTransform}
			>
				<div class="font-semibold text-zinc-900 tabular-nums">
					{formatCents(activePoint.balanceCents, getLocale(), baseUnit)}
				</div>
				{#if activePoint.bounds}
					<div class="mt-0.5 text-zinc-600 tabular-nums">{rangeText(activePoint.bounds)}</div>
				{/if}
				<div class="mt-0.5 text-zinc-400">
					{pointDateLabel(activeIndex ?? -1, activePoint.date)}
				</div>
				{#each activePoint.events as event (event.label + event.amountCents)}
					<div class="mt-1 flex items-center gap-1.5 border-t border-zinc-100 pt-1 text-zinc-500">
						<span class="truncate">{event.label}</span>
						<span class="font-medium text-zinc-700 tabular-nums">
							{formatCents(event.amountCents, getLocale(), baseUnit)}
						</span>
					</div>
				{/each}
			</div>
		{/if}
	</div>
	<div class="mt-1 flex justify-between text-xs text-zinc-500">
		<span>{formatFullDate(points[0].date)}</span>
		<span>{formatFullDate(points[points.length - 1].date)}</span>
	</div>
	<div class="sr-only">
		<table>
			<caption>{m.forecast_chart_caption()}</caption>
			<tbody>
				{#each points as point, index (point.date)}
					<tr>
						<th scope="row">{formatFullDate(point.date)}</th>
						<td>{formatCents(point.balanceCents, getLocale(), baseUnit)}</td>
						<td>{pointStatusLabel(index)}</td>
						<td>{point.bounds ? rangeText(point.bounds) : ''}</td>
						<td>
							{point.events
								.map(
									(event) =>
										`${event.label} ${formatCents(event.amountCents, getLocale(), baseUnit)}`
								)
								.join(', ')}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}
