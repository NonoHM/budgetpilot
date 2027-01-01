import { isStorableIsoDate } from '$lib/domain/transaction';

/**
 * The periods a tool takes, and the days they cover. The model names a month, a year or a range of
 * months; the app works out every day, so a period can be wrong but never half a month off.
 */
export interface AssistantPeriod {
	/** First and last day, both included. */
	from: string;
	to: string;
	/** Its last day is still to come. */
	running: boolean;
}

export const PERIOD_WORDS = ['this_month', 'last_month', 'this_year', 'last_year'] as const;
/** Ten years: what a person compares, and the most rows a question makes the app read at once. */
export const MAX_PERIOD_MONTHS = 120;
/** `2026-03..2026-06` is the longest. */
export const PERIOD_MAX_CHARS = 20;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const YEAR = /^\d{4}$/;

const monthIndex = (month: string) =>
	Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthAt = (index: number) =>
	`${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
export const lastDayOf = (month: string) =>
	new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0))
		.toISOString()
		.slice(0, 10);

/** The first and last month `asked` names, or `null` when it is no period. */
function monthsOf(asked: string, today: string): [string, string] | null {
	const thisMonth = today.slice(0, 7);
	const year = Number(today.slice(0, 4));
	if (asked === 'this_month') return [thisMonth, thisMonth];
	if (asked === 'last_month') {
		const last = monthAt(monthIndex(thisMonth) - 1);
		return [last, last];
	}
	if (asked === 'this_year') return [`${year}-01`, `${year}-12`];
	if (asked === 'last_year') return [`${year - 1}-01`, `${year - 1}-12`];
	// What a model writes for « since November », whatever it is told.
	if (asked.startsWith('since ')) {
		const since = asked.slice('since '.length).trim();
		if (!YEAR.test(since) && !MONTH.test(since)) return null;
		return [YEAR.test(since) ? `${since}-01` : since, thisMonth];
	}
	const ends = asked.split('..').map((end) => end.trim());
	if (ends.length > 2) return null;
	const read = ends.map((end): [string, string] | null =>
		YEAR.test(end) ? [`${end}-01`, `${end}-12`] : MONTH.test(end) ? [end, end] : null
	);
	const first = read[0];
	const last = read[read.length - 1];
	return first && last ? [first[0], last[1]] : null;
}

/** The period, or `null` for anything that is not one: unknown, backwards, too long or unstorable. */
export function readPeriod(asked: string, today: string): AssistantPeriod | null {
	if (asked.length > PERIOD_MAX_CHARS) return null;
	const months = monthsOf(asked.trim(), today);
	if (!months) return null;
	const [first, last] = months;
	const length = monthIndex(last) - monthIndex(first) + 1;
	if (length < 1 || length > MAX_PERIOD_MONTHS) return null;
	const from = `${first}-01`;
	const to = lastDayOf(last);
	if (!isStorableIsoDate(from) || !isStorableIsoDate(to)) return null;
	return { from, to, running: to >= today };
}

/** Every month of it, in order. */
export function monthsIn({ from, to }: AssistantPeriod): string[] {
	const first = monthIndex(from);
	return Array.from({ length: monthIndex(to) - first + 1 }, (_, index) => monthAt(first + index));
}

/** As many months, just before it. `null` when they go back past what a row can hold. */
export function periodBefore(period: AssistantPeriod, today: string): AssistantPeriod | null {
	const first = monthIndex(period.from);
	const length = monthIndex(period.to) - first + 1;
	return readPeriod(`${monthAt(first - length)}..${monthAt(first - 1)}`, today);
}

/**
 * The two sides of a comparison. When one is still running and the other, as long, is over, both stop
 * at the same day, as the change does on Reports (#435): three days of August against the whole of
 * July read as spending cut by nine tenths, and a salary typed in ahead as one that doubled. Any
 * other pair is compared whole, and each side says its own days.
 */
export function comparable(
	period: AssistantPeriod,
	other: AssistantPeriod,
	today: string
): [AssistantPeriod, AssistantPeriod] {
	const months = ({ from, to }: AssistantPeriod) => monthIndex(to) - monthIndex(from);
	// One that has not begun holds nothing to match the days of, and one on its last day is over.
	const isOpen = ({ running, from, to }: AssistantPeriod) => running && from <= today && to > today;
	const open = isOpen(period) ? period : other;
	const over = open === period ? other : period;
	if (!isOpen(open) || over.running || months(over) !== months(open)) return [period, other];
	const month = monthAt(monthIndex(over.from) + monthIndex(today) - monthIndex(open.from));
	const sameDay = `${month}${today.slice(7, 10)}`;
	const lastDay = lastDayOf(month);
	const cut = (side: AssistantPeriod): AssistantPeriod => ({
		...side,
		to: side === open ? today : sameDay < lastDay ? sameDay : lastDay
	});
	return [cut(period), cut(other)];
}
