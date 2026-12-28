<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { locales } from '$lib/paraglide/runtime';
	import type { RangeCalendarSize } from '$lib/domain/rangeCalendar';
	import RangeCalendar, { type RangeCalendarRange } from './RangeCalendar.svelte';

	/**
	 * `RangeCalendar` choosing a period: its words, and the one rule that is not bits-ui's. Shared by
	 * the Period filter and the export dialog, so a period is picked the same way in both.
	 *
	 * The rule: clicking a day BEFORE the start does not silently swap the bounds, it restarts the
	 * range at that day. A silent permutation loses the reader the thread of what they just designated.
	 * Re-clicking the start itself is left alone: that is a legitimate one-day range.
	 */
	let {
		value,
		onValueChange,
		size,
		cell,
		locale,
		todayIso,
		anchorIso
	}: {
		value: RangeCalendarRange;
		onValueChange: (range: RangeCalendarRange) => void;
		size: RangeCalendarSize;
		/** The width of a day, as in `RangeCalendar`. */
		cell?: string;
		locale: (typeof locales)[number];
		todayIso: string;
		anchorIso: string;
	} = $props();

	/**
	 * ONE backward click produces TWO synchronous `onValueChange` calls from bits-ui, and this flag is
	 * what stops the second one from undoing the first.
	 *
	 * Clicking a day before the placed start makes bits-ui's `handleCellClick` swap the bounds
	 * internally: it calls `#setStartValue(earlierDay)` — emitting `{earlier, null}` — and then
	 * `#setEndValue(oldStart)` immediately after, emitting `{earlier, oldStart}`, both in the same
	 * tick. The guard below only recognises the FIRST, because by the time the second arrives the
	 * caller's start already equals `next.start`. Without this flag the second call writes the old
	 * start back as an end: click 10 June then 5 June and you would land on 5 June → 10 June.
	 *
	 * Cleared on a microtask rather than on the next call, so that a click which for any reason emits
	 * only once cannot leave the flag armed and swallow the user's NEXT, legitimate click. Both
	 * bits-ui events are synchronous, so they are always both seen before the microtask runs.
	 *
	 * The restarted range is handed over in that same microtask, never before: bits-ui's second write
	 * lands on its own copy of `value`, and a copy written after ours keeps the old end. The next day
	 * clicked then started a third range instead of ending this one.
	 */
	let swallowSwapCompletion = false;

	function pick(next: RangeCalendarRange): void {
		if (swallowSwapCompletion) {
			swallowSwapCompletion = false;
			return;
		}
		const hadStartOnly = value.start !== null && value.end === null;
		if (hadStartOnly && next.start !== null && next.start !== value.start) {
			swallowSwapCompletion = true;
			const start = next.start;
			queueMicrotask(() => {
				swallowSwapCompletion = false;
				onValueChange({ start, end: null });
			});
			return;
		}
		onValueChange(next);
	}

	const longDate = $derived(
		new Intl.DateTimeFormat(locale, {
			weekday: 'long',
			day: 'numeric',
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		})
	);
	const monthCaption = $derived(
		new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
	);
	const say = (formatter: Intl.DateTimeFormat, iso: string) =>
		iso ? formatter.format(new Date(`${iso}T00:00:00.000Z`)) : '';
</script>

<RangeCalendar
	{value}
	onValueChange={pick}
	{size}
	{cell}
	{locale}
	{todayIso}
	{anchorIso}
	copy={{
		rangeStart: m.transactions_period_calendar_range_start(),
		rangeEnd: m.transactions_period_calendar_range_end(),
		awaitingEnd: ({ date }) => m.transactions_period_calendar_awaiting_end({ date }),
		rangeSelected: ({ from, to, days }) =>
			m.transactions_period_calendar_range_selected({ from, to, days }),
		empty: m.transactions_period_calendar_empty()
	}}
	formatLongDate={(iso) => say(longDate, iso)}
	formatMonthCaption={(iso) => say(monthCaption, iso)}
	gridLabel={m.transactions_period_calendar_grid_label()}
	previousMonthLabel={m.transactions_period_calendar_prev_month()}
	nextMonthLabel={m.transactions_period_calendar_next_month()}
/>
