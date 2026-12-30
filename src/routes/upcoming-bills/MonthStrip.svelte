<script lang="ts">
	import ChartReader from '$lib/components/ui/ChartReader.svelte';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { UpcomingBillsMonthView } from '$lib/server/upcoming-bills/service';
	import { billAmount } from './billAmount';

	/**
	 * The month as a line, inside the card that leads the screen: one bar per day with a payment,
	 * taller when more money moves, in the colours the list below uses. Several payments of a day
	 * share its bar, so a busy 1st never runs into the 2nd. A day read says its payments.
	 */
	let { bills }: { bills: Pick<UpcomingBillsMonthView, 'month' | 'todayIso' | 'rows'> } = $props();

	type Row = UpcomingBillsMonthView['rows'][number];

	const MIN_BAR = 8;
	const MAX_BAR = 40;
	/** Payments written on a day's card before the rest is counted, never a rest of one. */
	const WRITTEN = 4;
	const SHADES = {
		overdue: 'bg-amber-700',
		settled: 'bg-zinc-400',
		income: 'bg-emerald-600',
		expense: 'bg-zinc-950'
	};

	const dayOf = (iso: string) => Number(iso.slice(8, 10));
	const shadeOf = (row: Row) =>
		SHADES[row.status === 'overdue' || row.status === 'settled' ? row.status : row.direction];
	const centsOf = (row: Row) =>
		row.status === 'settled' ? Math.abs(row.amountCents) : row.averageAmountCents;

	const lastDay = $derived(
		new Date(
			Date.UTC(Number(bills.month.slice(0, 4)), Number(bills.month.slice(5, 7)), 0)
		).getUTCDate()
	);
	const today = $derived(bills.todayIso.startsWith(bills.month) ? dayOf(bills.todayIso) : null);
	const days = $derived(
		Array.from({ length: lastDay }, (_, index) => {
			const rows = bills.rows.filter(
				(row) => row.status !== 'ignored' && dayOf(row.dateIso) === index + 1
			);
			return { day: index + 1, rows, cents: rows.reduce((sum, row) => sum + centsOf(row), 0) };
		})
	);
	const largest = $derived(Math.max(1, ...days.map(({ cents }) => cents)));
	// A square root, so a rent leaves a subscription visible.
	const barHeight = (cents: number) =>
		`${Math.round(MIN_BAR + (MAX_BAR - MIN_BAR) * Math.sqrt(cents / largest))}px`;
	const wordOf = (row: Row) =>
		row.status === 'overdue'
			? m.bills_date_late_short({ count: row.daysLate ?? 0 })
			: row.status === 'settled'
				? row.direction === 'income'
					? m.bills_strip_received()
					: m.bills_strip_paid()
				: row.tier === 'uncertain'
					? m.bills_amount_excluded()
					: null;
	const marks = $derived(
		days
			.filter(({ rows }) => rows.length > 0)
			.map(({ day, rows }) => {
				const ordered = rows.toSorted(
					(a, b) =>
						Number(b.status === 'overdue') - Number(a.status === 'overdue') ||
						centsOf(b) - centsOf(a)
				);
				const written = ordered.slice(0, rows.length > WRITTEN + 1 ? WRITTEN : rows.length);
				const date = formatShortDate(rows[0].dateIso, getLocale());
				const rest =
					rows.length > written.length
						? m.bills_strip_more({ count: rows.length - written.length })
						: null;
				const payments = written.map((row) =>
					[row.label, wordOf(row), billAmount(row)].filter(Boolean).join(' ')
				);
				return {
					key: rows[0].dateIso,
					at: (day - 0.5) / lastDay,
					label: m.bills_strip_day({
						date,
						payments: [...payments, rest].filter(Boolean).join(', ')
					}),
					date,
					written,
					rest
				};
			})
	);
	// Today is always written; a landmark too close to it gives way.
	const labels = $derived([
		...[1, 8, 15, 22, lastDay].filter((day) => today === null || Math.abs(day - today) > 2),
		...(today === null ? [] : [today])
	]);
</script>

<div data-theme="dark" data-month-strip class="px-5 pb-5 @[52rem]:px-8 @[52rem]:pb-7">
	<ChartReader label={m.bills_strip_label()} {marks}>
		{#snippet drawing(read)}
			<div class="flex h-11 items-end border-b border-zinc-300">
				{#each days as { day, rows, cents } (day)}
					<div data-day={day} class="relative flex h-full flex-1 items-end justify-center">
						{#if day === today}
							<span data-today class="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-zinc-500"
							></span>
						{/if}
						{#if rows.length > 0 && read?.key === rows[0].dateIso}
							<span data-reading class="absolute inset-x-0 -bottom-px h-0.5 bg-zinc-950"></span>
						{/if}
						{#if rows.length > 0}
							{@const faded = read !== null && read.key !== rows[0].dateIso}
							<span
								data-bar
								data-faded={faded ? '' : undefined}
								style:height={barHeight(cents)}
								class="relative flex w-1.5 flex-col overflow-hidden rounded-t-full transition-opacity duration-150 @[52rem]:w-2.5 {faded
									? 'opacity-20'
									: ''}"
							>
								{#each rows as row (row.rowKey)}
									<span
										style:flex-grow={Math.max(1, centsOf(row))}
										class="min-h-px basis-0 transition-colors duration-150 {shadeOf(row)}"
									></span>
								{/each}
							</span>
						{/if}
					</div>
				{/each}
			</div>
		{/snippet}
		{#snippet axis()}
			<div data-landmarks class="relative mt-1.5 h-4 text-xs text-zinc-500 tabular-nums">
				{#each labels as day (day)}
					<span
						class="absolute -translate-x-1/2 {day === today ? 'font-semibold text-zinc-950' : ''}"
						style:left="{((day - 0.5) / lastDay) * 100}%"
					>
						{day}
					</span>
				{/each}
			</div>
		{/snippet}
		{#snippet card({ date, written, rest })}
			<div data-day-read class="font-semibold text-zinc-900">{date}</div>
			{#each written as row (row.rowKey)}
				<div data-line class="mt-1 flex items-center gap-2 text-zinc-600">
					<span class="size-2 shrink-0 rounded-full {shadeOf(row)}"></span>
					<span class="min-w-0 truncate">{row.label}</span>
					{#if wordOf(row)}
						<span class="shrink-0 {row.status === 'overdue' ? 'text-amber-700' : 'text-zinc-500'}">
							{wordOf(row)}
						</span>
					{/if}
					<span
						class="ml-auto shrink-0 pl-2 font-medium tabular-nums {row.status === 'settled'
							? 'text-zinc-500'
							: row.amountCents >= 0
								? 'text-emerald-600'
								: 'text-zinc-900'}"
					>
						{billAmount(row)}
					</span>
				</div>
			{/each}
			{#if rest}<div data-line class="mt-1 text-zinc-500">{rest}</div>{/if}
		{/snippet}
	</ChartReader>
</div>
