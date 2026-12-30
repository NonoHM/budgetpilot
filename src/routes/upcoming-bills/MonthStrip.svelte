<script lang="ts">
	import type { UpcomingBillsMonthView } from '$lib/server/upcoming-bills/service';

	/**
	 * The month as a line, inside the card that leads the screen: one bar per day with a payment,
	 * taller when more money moves, in the colours the list below uses. Several payments of a day
	 * share its bar, so a busy 1st never runs into the 2nd. It repeats the list, so it is not read
	 * aloud.
	 */
	let { bills }: { bills: Pick<UpcomingBillsMonthView, 'month' | 'todayIso' | 'rows'> } = $props();

	type Row = UpcomingBillsMonthView['rows'][number];

	const MIN_BAR = 8;
	const MAX_BAR = 40;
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
	// Today is always written; a landmark too close to it gives way.
	const labels = $derived([
		...[1, 8, 15, 22, lastDay].filter((day) => today === null || Math.abs(day - today) > 2),
		...(today === null ? [] : [today])
	]);
</script>

<div
	data-theme="dark"
	data-month-strip
	aria-hidden="true"
	class="px-5 pb-5 @[52rem]:px-8 @[52rem]:pb-7"
>
	<div class="flex h-11 items-end border-b border-zinc-300">
		{#each days as { day, rows, cents } (day)}
			<div data-day={day} class="relative flex h-full flex-1 items-end justify-center">
				{#if day === today}
					<span data-today class="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-zinc-500"
					></span>
				{/if}
				{#if rows.length > 0}
					<span
						data-bar
						style:height={barHeight(cents)}
						class="relative flex w-1.5 flex-col overflow-hidden rounded-t-full @[52rem]:w-2.5"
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
	<div class="relative mt-1.5 h-4 text-xs text-zinc-500 tabular-nums">
		{#each labels as day (day)}
			<span
				class="absolute -translate-x-1/2 {day === today ? 'font-semibold text-zinc-950' : ''}"
				style:left="{((day - 0.5) / lastDay) * 100}%"
			>
				{day}
			</span>
		{/each}
	</div>
</div>
