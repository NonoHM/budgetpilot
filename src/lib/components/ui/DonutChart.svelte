<script module lang="ts">
	export interface DonutSegment {
		label: string;
		color: string;
		pct: number; // 0-100, share of the total
	}
</script>

<script lang="ts">
	import { sectionTitle } from '$lib/styles';
	import { formatPercent } from '$lib/domain/typography';
	import { fitFontSize, textEms } from '$lib/domain/textFit';
	import { apportionPercentages } from '$lib/domain/apportion';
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
</script>

<div class="flex flex-wrap items-baseline justify-between gap-x-3">
	<h3 class="{sectionTitle} text-zinc-900">{title}</h3>
	<span class="text-xs text-zinc-500">{meta}</span>
</div>
{#if segments.length > 0}
	<div class="mt-4 flex flex-col items-center gap-6 lg:flex-row">
		<div
			class="relative aspect-square max-w-full shrink-0 {huge ? 'w-52' : 'w-44'} {long
				? ''
				: 'lg:w-32'}"
			role="img"
			aria-label={ariaLabel ?? title}
		>
			<svg viewBox="0 0 {SIZE} {SIZE}" class="h-full w-full -rotate-90">
				{#each arcs as arc, i (i)}
					<circle
						cx={CENTER}
						cy={CENTER}
						r={RADIUS}
						fill="none"
						stroke={arc.color}
						stroke-width="16"
						stroke-dasharray={arc.dasharray}
						stroke-dashoffset={arc.dashoffset}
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
				<span class="text-xs text-zinc-500">
					{centerCaption}
				</span>
				<span
					data-donut-total
					class="text-(length:--total-size) leading-[1.4] font-semibold whitespace-nowrap text-zinc-900 tabular-nums {long
						? ''
						: 'lg:text-base lg:leading-normal'}"
					style:--total-size={fitFontSize(1.25, [centerValue], '2px')}
				>
					{centerValue}
				</span>
			</div>
		</div>
		<ul class="w-full flex-1 space-y-2 text-[13px] lg:max-w-md">
			{#each segments as segment, i (i)}
				<li class="flex items-center gap-2">
					<svg class="h-2.5 w-2.5 shrink-0" viewBox="0 0 10 10" aria-hidden="true">
						<rect width="10" height="10" rx="2" fill={segment.color} />
					</svg>
					<span class="flex-1 truncate text-zinc-700">{segment.label}</span>
					<span class="font-medium text-zinc-900 tabular-nums">
						{formatPercent(legendPercents[i])}
					</span>
				</li>
			{/each}
		</ul>
	</div>
{:else}
	<p class="mt-4 text-sm text-zinc-500">{emptyText}</p>
{/if}
