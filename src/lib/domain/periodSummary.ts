import { formatMonthLabel } from './dateFormat';
import { periodPresetRange } from './periodPresets';

/**
 * A period in a line of text: « December 2026 » for a whole month, else its two days, with the year.
 * For a place that wraps. The filter's trigger, which cannot, has its own ladder (`periodLabel.ts`).
 */
export function periodSummary(from: string, to: string, locale: string): string {
	const month = periodPresetRange('thisMonth', from);
	if (month.from === from && month.to === to) return formatMonthLabel(from.slice(0, 7), locale);
	const day = new Intl.DateTimeFormat(locale, {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		timeZone: 'UTC'
	});
	return day.formatRange(new Date(from), new Date(to));
}
