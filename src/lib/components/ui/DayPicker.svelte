<script lang="ts">
	import { tick } from 'svelte';
	import RangeCalendar, { type RangeCalendarRange } from './RangeCalendar.svelte';
	import Icon from './Icon.svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	/**
	 * One day, picked on the app's calendar. The grid is `RangeCalendar` holding a one-day range, so
	 * its look and its keyboard are the ones of the period filter.
	 *
	 * The calendar opens in the flow, under the button, and closes on the pick: a window over a dialog
	 * would hide the form it belongs to. A day is always chosen, so there is no empty state.
	 */
	let {
		value = $bindable(),
		open = $bindable(false),
		minIso,
		maxIso,
		todayIso,
		label,
		gridLabel,
		chosenLabel,
		sayChosen
	}: {
		/** ISO day. */
		value: string;
		open?: boolean;
		minIso: string;
		maxIso: string;
		todayIso: string;
		label: string;
		gridLabel: string;
		/** Read after the chosen day by a screen reader, e.g. « last day ». */
		chosenLabel: string;
		/** The line under the grid, e.g. « Last day: Saturday, March 27, 2027. ». */
		sayChosen: (args: { date: string }) => string;
	} = $props();

	const locale = getLocale();
	const formatter = (options: Intl.DateTimeFormatOptions) => {
		const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
		return (iso: string) => format.format(new Date(`${iso}T00:00:00.000Z`));
	};
	const formatDay = formatter({ dateStyle: 'medium' });
	const formatLongDate = formatter({ dateStyle: 'full' });
	const formatMonthCaption = formatter({ month: 'long', year: 'numeric' });

	const calendarId = $props.id();
	let trigger = $state<HTMLButtonElement>();

	async function pick({ start, end }: RangeCalendarRange): Promise<void> {
		// A tap on the day already chosen comes back alone, then the next one as a range from it: the
		// bound that is not the current day is the one just tapped.
		value = (end !== value ? end : null) ?? start ?? value;
		open = false;
		await tick();
		trigger?.focus();
	}
</script>

<div>
	<button
		bind:this={trigger}
		type="button"
		aria-label="{label}, {formatDay(value)}"
		aria-expanded={open}
		aria-controls={open ? calendarId : undefined}
		onclick={() => (open = !open)}
		class="flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 focus:border-zinc-500 focus:ring-2 focus:ring-zinc-400 focus:outline-none"
	>
		{formatDay(value)}
		<Icon name="calendar" class="h-4 w-4 shrink-0 text-zinc-500" />
	</button>
	{#if open}
		<div
			id={calendarId}
			class="@container mt-2 scroll-mb-4"
			{@attach (node) => node.scrollIntoView({ block: 'nearest' })}
		>
			<div class="mx-auto w-fit">
				<RangeCalendar
					value={{ start: value, end: value }}
					onValueChange={pick}
					size="touch"
					cell="min(44px, calc(100cqw / 7))"
					{locale}
					{todayIso}
					{minIso}
					{maxIso}
					anchorIso={value}
					copy={{
						rangeStart: chosenLabel,
						rangeEnd: chosenLabel,
						awaitingEnd: sayChosen,
						rangeSelected: ({ from }) => sayChosen({ date: from }),
						empty: ''
					}}
					{formatLongDate}
					{formatMonthCaption}
					{gridLabel}
					previousMonthLabel={m.transactions_period_calendar_prev_month()}
					nextMonthLabel={m.transactions_period_calendar_next_month()}
				/>
			</div>
		</div>
	{/if}
</div>
