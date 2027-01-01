<script module lang="ts">
	export interface DonutSegment {
		label: string;
		color: string;
		pct: number; // 0-100, share of the total
		/** Written, currency included: what the middle of the ring says while the slice is read. */
		amount: string;
	}
</script>

<script lang="ts">
	import { sectionTitle } from '$lib/styles';
	import { formatPercent } from '$lib/domain/typography';
	import { fitFontSize, textEms } from '$lib/domain/textFit';
	import { apportionPercentages } from '$lib/domain/apportion';
	import { ChartReading } from './chartReading.svelte';

	let {
		segments,
		othersColor,
		title,
		meta,
		centerCaption,
		centerValue,
		emptyText,
		ariaLabel
	}: {
		segments: DonutSegment[];
		othersColor: string;
		title: string;
		meta: string;
		centerCaption: string;
		centerValue: string;
		emptyText: string;
		ariaLabel?: string;
	} = $props();

	// Hand-rolled SVG ring (stroke-dasharray trick on a circle), same pattern as
	// NetWorthChart.svelte — no charting library, and segment colors are set via the SVG
	// `stroke`/`fill` presentation attributes rather than a CSS `style="background: ..."`:
	// those attributes aren't governed by the `style-src` CSP directive, unlike inline styles,
	// so this avoids `unsafe-inline` entirely without any visual change (a conic-gradient
	// circle and a stroked ring render identically here).
	const SIZE = 100;
	const CENTER = SIZE / 2;
	const RADIUS = 40;
	const THICKNESS = 16;
	const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

	interface RingArc {
		color: string;
		dasharray: string;
		dashoffset: number;
	}

	function buildArcs(segs: DonutSegment[]): RingArc[] {
		if (segs.length === 0) {
			return [{ color: othersColor, dasharray: `${CIRCUMFERENCE} 0`, dashoffset: 0 }];
		}
		let cursorPct = 0;
		const arcs: RingArc[] = [];
		for (const seg of segs) {
			const pct = Math.max(0, Math.min(seg.pct, 100 - cursorPct));
			const length = (pct / 100) * CIRCUMFERENCE;
			arcs.push({
				color: seg.color,
				dasharray: `${length} ${CIRCUMFERENCE - length}`,
				dashoffset: -((cursorPct / 100) * CIRCUMFERENCE)
			});
			cursorPct += pct;
		}
		if (cursorPct < 100) {
			const length = ((100 - cursorPct) / 100) * CIRCUMFERENCE;
			arcs.push({
				color: othersColor,
				dasharray: `${length} ${CIRCUMFERENCE - length}`,
				dashoffset: -((cursorPct / 100) * CIRCUMFERENCE)
			});
		}
		return arcs;
	}

	const arcs = $derived(buildArcs(segments));

	const totalEms = $derived(textEms(centerValue));
	// The hole of the small ring holds six em. Past that the wide screen keeps the phone's ring, and
	// the total shrinks inside it (#1744).
	const long = $derived(totalEms > 6);
	/** Ten digits need a wider hole to stay at 12 px. */
	const huge = $derived(totalEms > 10);

	/**
	 * The legend's whole-number shares, apportioned rather than rounded one at a time.
	 *
	 * The set handed to `apportionPercentages` is the labelled segments only, and the function
	 * accounts for the unlabelled remainder itself, which is the same remainder `buildArcs` draws
	 * as the trailing arc above. So a legend whose segments are the whole sums to 100, and a legend
	 * showing the top five of twelve categories keeps summing to its own share of the whole rather
	 * than being inflated to 100.
	 */
	const legendPercents = $derived(apportionPercentages(segments.map((segment) => segment.pct)));

	/**
	 * Read one slice at a time (#2021), on the ring or on its row: each lights the other, and the
	 * middle of the ring, which holds the total at rest, says the amount. Nothing floats, so nothing
	 * is hidden. Same gestures as `ChartReader`.
	 */
	const slices = $derived(
		segments.map((segment, index) => ({
			...segment,
			index,
			key: `${index}-${segment.label}`,
			percent: formatPercent(legendPercents[index]),
			label: [segment.label, segment.amount, formatPercent(legendPercents[index])].join(' · '),
			name: segment.label
		}))
	);
	let root = $state<HTMLElement>();
	let ring = $state<HTMLElement>();
	const reading = new ChartReading(
		() => slices,
		() => root,
		{ rows: true }
	);
	const read = $derived(reading.read);

	/** By angle and distance: what a dashed stroke answers to differs from one browser to another. */
	function sliceOnRing(event: PointerEvent): string | null {
		const box = ring!.getBoundingClientRect();
		const x = ((event.clientX - box.left) / box.width - 0.5) * SIZE;
		const y = ((event.clientY - box.top) / box.height - 0.5) * SIZE;
		const distance = Math.hypot(x, y);
		if (distance < RADIUS - THICKNESS / 2 || distance > RADIUS + THICKNESS / 2) return null;
		// Clockwise from the top, as drawn.
		const turn = ((Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1) * 100;
		let end = 0;
		return slices.find((slice) => turn < (end += slice.pct))?.key ?? null;
	}

	function readUnder(event: PointerEvent): void {
		const target = event.target as Element;
		const row = target.closest<HTMLElement>('[data-slice]');
		reading.point(row?.dataset.slice ?? (ring?.contains(target) ? sliceOnRing(event) : null));
	}
</script>

<svelte:window onkeydowncapture={reading.escape} onpointerdown={reading.pressElsewhere} />

<div class="flex items-baseline justify-between">
	<h3 class="{sectionTitle} text-zinc-900">{title}</h3>
	<span class="text-xs text-zinc-400">{meta}</span>
</div>
{#if segments.length > 0}
	<div
		bind:this={root}
		role="presentation"
		class="mt-4 flex touch-pan-y flex-col items-center gap-6 lg:flex-row"
		onpointermove={readUnder}
		onpointerdown={readUnder}
		onpointercancel={() => reading.point(null)}
		onpointerleave={reading.leave}
	>
		<div
			bind:this={ring}
			class="relative shrink-0 {huge ? 'h-52 w-52' : 'h-44 w-44'} {long ? '' : 'lg:h-32 lg:w-32'}"
			role="img"
			aria-label={ariaLabel ?? title}
		>
			<svg viewBox="0 0 {SIZE} {SIZE}" class="h-full w-full -rotate-90">
				{#each arcs as arc, i (i)}
					{@const faded = read !== null && read.index !== i}
					<circle
						cx={CENTER}
						cy={CENTER}
						r={RADIUS}
						fill="none"
						stroke={arc.color}
						stroke-width={THICKNESS}
						stroke-dasharray={arc.dasharray}
						stroke-dashoffset={arc.dashoffset}
						data-faded={faded ? '' : undefined}
						class="transition-opacity duration-150 {faded ? 'opacity-20' : ''}"
					/>
				{/each}
			</svg>
			<div
				class="@container absolute {huge
					? 'inset-[26px]'
					: 'inset-[22px]'} flex flex-col items-center justify-center rounded-full bg-white {long
					? ''
					: 'lg:inset-[15px]'}"
			>
				<span class="max-w-full truncate px-2 text-xs text-zinc-500">
					{read?.name ?? centerCaption}
				</span>
				<span
					data-donut-total
					class="text-(length:--total-size) leading-[1.4] font-semibold whitespace-nowrap text-zinc-900 tabular-nums {long
						? ''
						: 'lg:text-base lg:leading-normal'}"
					style:--total-size={fitFontSize(1.25, [centerValue], '2px')}
				>
					{read?.amount ?? centerValue}
				</span>
			</div>
		</div>
		<ul class="-my-1 w-full flex-1 text-[13px] lg:max-w-md">
			{#each slices as slice, i (slice.key)}
				<li
					data-slice={slice.key}
					data-read={read?.key === slice.key ? '' : undefined}
					class="relative -mx-2 rounded-md px-2 py-1 {read?.key === slice.key ? 'bg-zinc-100' : ''}"
				>
					<div aria-hidden="true" class="flex items-center gap-2">
						<svg class="h-2.5 w-2.5 shrink-0" viewBox="0 0 10 10">
							<rect width="10" height="10" rx="2" fill={slice.color} />
						</svg>
						<span class="flex-1 truncate text-zinc-700">{slice.name}</span>
						<span class="font-medium text-zinc-900 tabular-nums">{slice.percent}</span>
					</div>
					<button
						{...reading.button(slice, i)}
						class="pointer-events-none absolute inset-0 rounded-md focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
					></button>
				</li>
			{/each}
		</ul>
	</div>
{:else}
	<p class="mt-4 text-sm text-zinc-500">{emptyText}</p>
{/if}
