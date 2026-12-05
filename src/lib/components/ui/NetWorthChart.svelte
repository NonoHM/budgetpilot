<script lang="ts">
	import { formatCents } from '$lib/domain/budget';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { NetWorthTimelinePoint } from '$lib/domain/netWorth';
	import type { Denomination } from '$lib/domain/money';
	import { baseDenomination } from '$lib/money/baseDenomination';

	let {
		series,
		denomination,
		onreading
	}: {
		series: NetWorthTimelinePoint[];
		/** The pair the totals are in (#1451): the page's totals pair, else the member's base. */
		denomination?: Denomination;
		/** The point being read, or null: the page shows its value in the headline (#1295). */
		onreading?: (point: NetWorthTimelinePoint | null) => void;
	} = $props();

	const unit = $derived(denomination ?? baseDenomination());

	// Periods counted back from the LAST snapshot, never from today, so the view is a pure function
	// of the series. A period is offered only when it hides some history and still
	// draws a line (#1295, as Trade Republic, Monarch and Actual offer 1M to 1Y presets).
	const PERIODS = [
		{ months: 1, label: () => m.net_worth_chart_period_1m() },
		{ months: 3, label: () => m.net_worth_chart_period_3m() },
		{ months: 6, label: () => m.net_worth_chart_period_6m() },
		{ months: 12, label: () => m.net_worth_chart_period_1y() }
	];
	// One point per day, the day's last snapshot: the chart's unit is the day (#204), and two
	// snapshots on one day drew a vertical tail at the curve's end (#1295).
	const daily = $derived(
		series.filter(
			(point, i) =>
				i === series.length - 1 ||
				series[i + 1].capturedAt.slice(0, 10) !== point.capturedAt.slice(0, 10)
		)
	);
	const ALL = 0;
	let periodMonths = $state(ALL);

	function cutoffFor(months: number): number {
		const last = new Date(daily[daily.length - 1].capturedAt);
		return Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - months, last.getUTCDate());
	}
	const offeredPeriods = $derived(
		daily.length < 2
			? []
			: PERIODS.filter(({ months }) => {
					const cutoff = cutoffFor(months);
					const kept = daily.filter((p) => new Date(p.capturedAt).getTime() >= cutoff).length;
					return kept >= 2 && kept < daily.length;
				})
	);
	const shown = $derived(
		periodMonths === ALL || !offeredPeriods.some((p) => p.months === periodMonths)
			? daily
			: daily.filter((point) => new Date(point.capturedAt).getTime() >= cutoffFor(periodMonths))
	);

	function choosePeriod(months: number): void {
		periodMonths = months;
		activeIndex = null;
	}

	// Signed change over the shown period; the percent is left out when the start is zero.
	const change = $derived.by(() => {
		if (shown.length < 2) return null;
		const first = shown[0].totalCents;
		const delta = shown[shown.length - 1].totalCents - first;
		const amount =
			(delta > 0 ? '+' : delta < 0 ? '-' : '') + formatCents(Math.abs(delta), getLocale(), unit);
		if (first === 0) return { delta, text: amount };
		const percent = new Intl.NumberFormat(getLocale(), {
			style: 'percent',
			signDisplay: 'exceptZero',
			minimumFractionDigits: 1,
			maximumFractionDigits: 1
		}).format(delta / Math.abs(first));
		return { delta, text: `${amount} (${percent})` };
	});

	// Drawn with preserveAspectRatio="none" into a box sized by CSS (#1295): the curve fills the
	// card's width and a fixed height instead of shrinking with a 600x160 ratio to 84 px at 390.
	const WIDTH = 600;
	const HEIGHT = 200;
	const PADDING = 8;

	// crypto.randomUUID() avoids gradient id collisions if several charts render at once.
	const gradientId = `net-worth-gradient-${crypto.randomUUID().slice(0, 8)}`;

	/**
	 * The DAY, never a time (#204). Used by all four readings of a point: the sr-only table, the
	 * point's `aria-label`, the SVG `<title>`, the readout above the curve and the period's start.
	 *
	 * `capturedAt` is a `DateTime` and its time half is not trustworthy. A BACKDATED snapshot is
	 * written at noon UTC as a sentinel meaning "no time" (`net-worth/service.ts:373` parses a
	 * plain `YYYY-MM-DD` into `T12:00:00.000Z`), while a snapshot saved without a date carries
	 * `new Date()` and a synced one carries the provider's instant — both real moments. Rendering
	 * an hour therefore announced « 14:00 » on a balance whose input was a day, indistinguishably
	 * from an hour that was true.
	 *
	 * Not fixed with a test against the sentinel instant: noon UTC is a legal real moment, and a
	 * magic-value check is wrong the day the sentinel moves. The unit of this screen is the day,
	 * so the day is what every reading shows. Two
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

	// X is proportional to elapsed TIME between snapshots, not to the point's index — two
	// updates a day apart and one six months later must not occupy equal horizontal space,
	// or the curve's slope stops meaning anything (see net-worth audit finding #2).
	const points = $derived.by(() => {
		if (shown.length === 0) return [];
		const totals = shown.map((point) => point.totalCents);
		const min = Math.min(...totals);
		const max = Math.max(...totals);
		const span = max - min || 1;
		const top = PADDING;
		const bottom = HEIGHT - PADDING;

		const timestamps = shown.map((point) => new Date(point.capturedAt).getTime());
		const minTs = Math.min(...timestamps);
		const maxTs = Math.max(...timestamps);
		const tsSpan = maxTs - minTs || 1;

		return shown.map((point, index) => {
			const x =
				shown.length === 1
					? WIDTH / 2
					: PADDING + ((timestamps[index] - minTs) / tsSpan) * (WIDTH - PADDING * 2);
			const y = bottom - ((point.totalCents - min) / span) * (bottom - top);
			return { x, y, capturedAt: point.capturedAt, totalCents: point.totalCents };
		});
	});

	// Each point owns the strip of x closer to it than to its neighbours.
	function columnStart(index: number): number {
		return index === 0 ? 0 : (points[index - 1].x + points[index].x) / 2;
	}
	function columnEnd(index: number): number {
		return index === points.length - 1 ? WIDTH : (points[index].x + points[index + 1].x) / 2;
	}

	// The point being read (hover, tap, keyboard or a finger dragged): its value replaces the change
	// line above the curve, as Trade Republic and Robinhood do, so nothing covers the curve.
	let activeIndex = $state<number | null>(null);
	const activePoint = $derived(activeIndex !== null ? (points[activeIndex] ?? null) : null);
	// The dot marks the point being read, else the latest one.
	const markedPoint = $derived(activePoint ?? points[points.length - 1] ?? null);
	$effect(() => {
		onreading?.(
			activePoint && { capturedAt: activePoint.capturedAt, totalCents: activePoint.totalCents }
		);
	});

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
	// no persisted hover), which would otherwise clear the readout the instant it was set.
	function handlePointerEnter(index: number, event: PointerEvent): void {
		if (event.pointerType === 'mouse') activeIndex = index;
	}
	function handlePointerLeave(event: PointerEvent): void {
		if (event.pointerType === 'mouse') dismissActivePoint();
	}

	// A finger dragged across the chart reads the nearest point, as on Trade Republic (#1295).
	// `touch-pan-y` on the svg keeps vertical page scroll and hands horizontal moves to this.
	function handleTouchScrub(event: PointerEvent): void {
		if (event.pointerType !== 'touch' || points.length === 0) return;
		const box = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
		const x = ((event.clientX - box.left) / box.width) * WIDTH;
		let nearest = 0;
		for (let index = 1; index < points.length; index++) {
			if (Math.abs(points[index].x - x) < Math.abs(points[nearest].x - x)) nearest = index;
		}
		activeIndex = nearest;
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
		tone === 'positive'
			? 'var(--color-emerald-500)'
			: tone === 'negative'
				? 'var(--color-rose-600)'
				: 'var(--color-zinc-500)'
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
	<div class="min-h-5 text-sm font-medium tabular-nums" aria-live="polite">
		{#if activePoint}
			<p data-net-worth-card class="text-zinc-900">
				<!-- The headline shows the value, as on Trade Republic (#1295); the live region keeps it. -->
				<span class="sr-only">
					{`${formatCents(activePoint.totalCents, getLocale(), unit)} · `}
				</span>{formatFullDate(activePoint.capturedAt)}
			</p>
		{:else if change}
			<p
				data-net-worth-change
				class={change.delta > 0
					? 'text-emerald-600'
					: change.delta < 0
						? 'text-rose-600'
						: 'text-zinc-500'}
			>
				{m.net_worth_chart_change_since({
					change: change.text,
					date: formatFullDate(shown[0].capturedAt)
				})}
			</p>
		{/if}
	</div>
	<div class="relative mt-3 h-56 sm:h-72 {toneTextClass}">
		<svg
			onpointermove={handleTouchScrub}
			onpointerdown={handleTouchScrub}
			class="h-full w-full touch-pan-y overflow-visible"
			viewBox="0 0 {WIDTH} {HEIGHT}"
			preserveAspectRatio="none"
			role="group"
			aria-label={m.net_worth_chart_caption()}
		>
			<defs>
				<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" stop-color={toneColor} stop-opacity="0.2" />
					<stop offset="100%" stop-color={toneColor} stop-opacity="0" />
				</linearGradient>
			</defs>
			<path d={areaPath} fill="url(#{gradientId})" stroke="none" />
			{#if activePoint}
				<line
					x1={activePoint.x}
					x2={activePoint.x}
					y1="0"
					y2={HEIGHT}
					class="stroke-zinc-300"
					stroke-width="1"
					vector-effect="non-scaling-stroke"
				/>
			{/if}
			<path
				d={linePath}
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linejoin="round"
				vector-effect="non-scaling-stroke"
			/>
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
					class="cursor-pointer outline-none"
				>
					<!-- The target is the point's whole column (#1295), at least 24 px at 390 (WCAG 2.2). -->
					<rect
						x={columnStart(index)}
						y="0"
						width={columnEnd(index) - columnStart(index)}
						height={HEIGHT}
						fill="transparent"
					/>
				</g>
			{/each}
		</svg>
		<!-- HTML, not SVG: a circle would stretch with preserveAspectRatio="none". -->
		{#if markedPoint}
			<div
				class="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-current"
				style:left="{(markedPoint.x / WIDTH) * 100}%"
				style:top="{(markedPoint.y / HEIGHT) * 100}%"
			></div>
		{/if}
	</div>
	{#if offeredPeriods.length > 0}
		<div
			role="radiogroup"
			aria-label={m.net_worth_chart_period_label()}
			class="mt-3 flex items-center justify-start gap-1"
		>
			{#each [...offeredPeriods, { months: ALL, label: () => m.net_worth_chart_period_all() }] as period (period.months)}
				<button
					type="button"
					role="radio"
					aria-checked={periodMonths === period.months}
					onclick={() => choosePeriod(period.months)}
					class="min-h-11 min-w-11 rounded-full px-2 text-sm tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none {periodMonths ===
					period.months
						? 'font-semibold text-zinc-900'
						: 'font-medium text-zinc-500 hover:text-zinc-900'}"
				>
					{period.label()}
				</button>
			{/each}
		</div>
	{/if}
	<div class="sr-only">
		<table>
			<caption>{m.net_worth_chart_caption()}</caption>
			<tbody>
				{#each shown as point, index (`${point.capturedAt}-${index}`)}
					<tr>
						<th scope="row">{formatFullDate(point.capturedAt)}</th>
						<td>{formatCents(point.totalCents, getLocale(), unit)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}
