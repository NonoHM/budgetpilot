<script lang="ts">
	import { formatCents } from '$lib/domain/budget';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { NetWorthTimelinePoint } from '$lib/domain/netWorth';
	import type { Denomination } from '$lib/domain/money';
	import { baseDenomination } from '$lib/money/baseDenomination';

	let {
		series,
		denomination
	}: {
		series: NetWorthTimelinePoint[];
		/** The pair the totals are in (#1451): the page's totals pair, else the member's base. */
		denomination?: Denomination;
	} = $props();

	const unit = $derived(denomination ?? baseDenomination());

	const WIDTH = 600;
	const HEIGHT = 160;
	const PADDING = 8;
	// Extra vertical room reserved so the max/min labels never clip the viewBox edges.
	const LABEL_MARGIN = 24;

	// crypto.randomUUID() avoids gradient id collisions if several charts render at once.
	const gradientId = `net-worth-gradient-${crypto.randomUUID().slice(0, 8)}`;

	/**
	 * The DAY, never a time (#204). Used by all four readings of a point: the sr-only table, the
	 * point's `aria-label`, the SVG `<title>` and the visible hover card.
	 *
	 * `capturedAt` is a `DateTime` and its time half is not trustworthy. A BACKDATED snapshot is
	 * written at noon UTC as a sentinel meaning "no time" (`net-worth/service.ts:373` parses a
	 * plain `YYYY-MM-DD` into `T12:00:00.000Z`), while a snapshot saved without a date carries
	 * `new Date()` and a synced one carries the provider's instant — both real moments. Rendering
	 * an hour therefore announced « 14:00 » on a balance whose input was a day, indistinguishably
	 * from an hour that was true.
	 *
	 * Not fixed with a test against the sentinel instant: noon UTC is a legal real moment, and a
	 * magic-value check is wrong the day the sentinel moves. The unit of this screen is the day —
	 * the axis labels below are already date-only — so the day is what every reading shows. Two
	 * snapshots on one date produce two rows with the same label and different amounts, which is a
	 * legibility cost and not a false statement, and that is the trade this takes.
	 */
	function formatFullDate(capturedAt: string): string {
		return new Date(capturedAt).toLocaleDateString(getLocale(), {
			day: 'numeric',
			month: 'short',
			year: 'numeric'
		});
	}

	// Light label: year only shown if different from the current year (app-wide date convention).
	function formatShortDate(capturedAt: string): string {
		const date = new Date(capturedAt);
		const includeYear = date.getFullYear() !== new Date().getFullYear();
		return date.toLocaleDateString(getLocale(), {
			day: 'numeric',
			month: 'short',
			year: includeYear ? 'numeric' : undefined
		});
	}

	// X is proportional to elapsed TIME between snapshots, not to the point's index — two
	// updates a day apart and one six months later must not occupy equal horizontal space,
	// or the curve's slope stops meaning anything (see net-worth audit finding #2).
	const points = $derived.by(() => {
		if (series.length === 0) return [];
		const totals = series.map((point) => point.totalCents);
		const min = Math.min(...totals);
		const max = Math.max(...totals);
		const span = max - min || 1;
		const top = PADDING + LABEL_MARGIN;
		const bottom = HEIGHT - PADDING - LABEL_MARGIN;

		const timestamps = series.map((point) => new Date(point.capturedAt).getTime());
		const minTs = Math.min(...timestamps);
		const maxTs = Math.max(...timestamps);
		const tsSpan = maxTs - minTs || 1;

		return series.map((point, index) => {
			const x =
				series.length === 1
					? WIDTH / 2
					: PADDING + ((timestamps[index] - minTs) / tsSpan) * (WIDTH - PADDING * 2);
			const y = bottom - ((point.totalCents - min) / span) * (bottom - top);
			return { x, y, capturedAt: point.capturedAt, totalCents: point.totalCents };
		});
	});

	// Picks the first point reaching the extremum (stable if several points tie).
	const maxPoint = $derived.by(() => {
		if (points.length === 0) return null;
		return points.reduce((best, point) => (point.totalCents > best.totalCents ? point : best));
	});
	const minPoint = $derived.by(() => {
		if (points.length === 0) return null;
		return points.reduce((best, point) => (point.totalCents < best.totalCents ? point : best));
	});

	function labelAnchor(x: number): 'start' | 'middle' | 'end' {
		if (x < 60) return 'start';
		if (x > WIDTH - 60) return 'end';
		return 'middle';
	}

	function labelTransform(x: number, side: 'above' | 'below'): string {
		const anchor = labelAnchor(x);
		const translateX = anchor === 'start' ? '0%' : anchor === 'end' ? '-100%' : '-50%';
		return `translate(${translateX}, ${side === 'above' ? 'calc(-100% - 6px)' : '6px'})`;
	}

	// Each point owns the strip of x closer to it than to its neighbours.
	function columnStart(index: number): number {
		return index === 0 ? 0 : (points[index - 1].x + points[index].x) / 2;
	}
	function columnEnd(index: number): number {
		return index === points.length - 1 ? WIDTH : (points[index].x + points[index + 1].x) / 2;
	}

	// Hover (desktop) / tap (mobile) card for the exact value at a point — the always-visible
	// max/min labels above stay untouched, this is a separate, transient detail on demand.
	let activeIndex = $state<number | null>(null);
	const activePoint = $derived(activeIndex !== null ? (points[activeIndex] ?? null) : null);

	// Always SETS (never toggles): a real click/tap is preceded by a synthetic mouseenter
	// (true for both mouse clicks and touch-compatibility mouse events), which already sets
	// activeIndex — a toggle here would immediately flip it back off on every click/tap.
	function selectPoint(index: number): void {
		activeIndex = index;
	}

	function dismissActivePoint(): void {
		activeIndex = null;
	}

	// Hover must only react to a genuine mouse (pointerType), never a touch tap: touch's
	// mouse-compatibility layer fires a full enter+leave pair for every tap (finger lifts,
	// no persisted hover), which would otherwise clear the card the instant it was set.
	function handlePointerEnter(index: number, event: PointerEvent): void {
		if (event.pointerType === 'mouse') activeIndex = index;
	}
	function handlePointerLeave(event: PointerEvent): void {
		if (event.pointerType === 'mouse') dismissActivePoint();
	}

	// Mobile browsers can fire a SECOND, independent click for a tap (their touch-to-mouse
	// compatibility layer) beyond the one that already bubbled through a point's own handler
	// and called stopPropagation() — so this window listener can't rely on propagation alone.
	// It checks the target directly instead: any click landing on a point is the point's own
	// business (it already set the right index), never a reason to dismiss.
	function handleWindowClick(event: MouseEvent): void {
		const target = event.target as Element | null;
		if (target?.closest('[data-net-worth-point]')) return;
		dismissActivePoint();
	}

	// Card sits above the point by default, flipping below when too close to the chart's top
	// edge (mirrors the same clamping logic already used for the max/min text labels).
	const activeCardTransform = $derived.by(() => {
		if (!activePoint) return '';
		const anchor = labelAnchor(activePoint.x);
		const translateX = anchor === 'start' ? '0%' : anchor === 'end' ? '-100%' : '-50%';
		const showAbove = activePoint.y > PADDING + LABEL_MARGIN + 20;
		const translateY = showAbove ? 'calc(-100% - 10px)' : '10px';
		return `translate(${translateX}, ${translateY})`;
	});

	// Colored by the sign of the current (latest) total only — never per-segment — so the
	// line stays a single consistent color even when the curve dips temporarily.
	const tone = $derived.by(() => {
		if (points.length === 0) return 'neutral';
		const currentTotal = points[points.length - 1].totalCents;
		if (currentTotal > 0) return 'positive';
		if (currentTotal < 0) return 'negative';
		return 'neutral';
	});

	const toneColor = $derived(
		tone === 'positive' ? '#10b981' : tone === 'negative' ? '#e11d48' : 'var(--color-zinc-500)'
	);
	const toneTextClass = $derived(
		tone === 'positive'
			? 'text-emerald-500'
			: tone === 'negative'
				? 'text-rose-600'
				: 'text-zinc-500'
	);

	const linePath = $derived(
		points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x},${point.y}`).join(' ')
	);
	// A single point has nothing to fill under (no line to close into an area).
	const areaPath = $derived(
		points.length < 2
			? ''
			: `${linePath} L${points[points.length - 1].x},${HEIGHT} L${points[0].x},${HEIGHT} Z`
	);
</script>

<svelte:window onclick={handleWindowClick} />

{#if points.length === 0}
	<p class="text-sm text-zinc-500">{m.net_worth_chart_empty()}</p>
{:else}
	<div class="relative">
		<svg
			class="w-full {toneTextClass}"
			viewBox="0 0 {WIDTH} {HEIGHT}"
			role="group"
			aria-label={m.net_worth_chart_caption()}
		>
			<defs>
				<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" stop-color={toneColor} stop-opacity="0.25" />
					<stop offset="100%" stop-color={toneColor} stop-opacity="0" />
				</linearGradient>
			</defs>
			<path d={areaPath} fill="url(#{gradientId})" stroke="none" />
			<path d={linePath} fill="none" stroke="currentColor" stroke-width="1.5" />
			{#each points as point, index (`${point.capturedAt}-${index}`)}
				<g
					role="button"
					tabindex="0"
					data-net-worth-point
					aria-label={`${formatFullDate(point.capturedAt)} · ${formatCents(point.totalCents, getLocale(), unit)}`}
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
					<!-- The target is the point's whole column (#1295): a circle scales with the chart and
					     fell to 13 px at 390, under the 24 px of WCAG 2.2 target size. -->
					<rect
						x={columnStart(index)}
						y="0"
						width={columnEnd(index) - columnStart(index)}
						height={HEIGHT}
						fill="transparent"
					/>
					<circle
						cx={point.x}
						cy={point.y}
						r={activeIndex === index ? 4 : 3}
						fill="var(--color-white)"
						stroke="currentColor"
						stroke-width="1.5"
					>
						<title>
							{formatFullDate(point.capturedAt)} · {formatCents(
								point.totalCents,
								getLocale(),
								unit
							)}
						</title>
					</circle>
				</g>
			{/each}
		</svg>
		<!-- HTML, not SVG text (#1295): text inside the viewBox scaled to 6 px at 390. -->
		{#if maxPoint}
			<div
				class="pointer-events-none absolute text-xs whitespace-nowrap text-zinc-500 tabular-nums"
				style:left="{(maxPoint.x / WIDTH) * 100}%"
				style:top="{(maxPoint.y / HEIGHT) * 100}%"
				style:transform={labelTransform(maxPoint.x, 'above')}
			>
				{m.net_worth_chart_max_label({
					amount: formatCents(maxPoint.totalCents, getLocale(), unit)
				})}
			</div>
		{/if}
		{#if minPoint && minPoint !== maxPoint}
			<div
				class="pointer-events-none absolute text-xs whitespace-nowrap text-zinc-500 tabular-nums"
				style:left="{(minPoint.x / WIDTH) * 100}%"
				style:top="{(minPoint.y / HEIGHT) * 100}%"
				style:transform={labelTransform(minPoint.x, 'below')}
			>
				{m.net_worth_chart_min_label({
					amount: formatCents(minPoint.totalCents, getLocale(), unit)
				})}
			</div>
		{/if}
		{#if activePoint}
			<div
				class="pointer-events-none absolute z-10 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs whitespace-nowrap shadow-sm"
				style:left="{(activePoint.x / WIDTH) * 100}%"
				style:top="{(activePoint.y / HEIGHT) * 100}%"
				style:transform={activeCardTransform}
			>
				<div class="font-semibold text-zinc-900 tabular-nums">
					{formatCents(activePoint.totalCents, getLocale(), unit)}
				</div>
				<div class="mt-0.5 text-zinc-400">{formatFullDate(activePoint.capturedAt)}</div>
			</div>
		{/if}
	</div>
	{#if series.length === 1}
		<div class="mt-1 text-center text-xs text-zinc-500">
			{formatShortDate(series[0].capturedAt)}
		</div>
	{:else}
		<div class="mt-1 flex justify-between text-xs text-zinc-500">
			<span>{formatShortDate(series[0].capturedAt)}</span>
			<span>{formatShortDate(series[series.length - 1].capturedAt)}</span>
		</div>
	{/if}
	<div class="sr-only">
		<table>
			<caption>{m.net_worth_chart_caption()}</caption>
			<tbody>
				{#each series as point, index (`${point.capturedAt}-${index}`)}
					<tr>
						<th scope="row">{formatFullDate(point.capturedAt)}</th>
						<td>{formatCents(point.totalCents, getLocale(), unit)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}
