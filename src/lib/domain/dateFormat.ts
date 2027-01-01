/**
 * Short display date ("31 juil.", or "31 juil. 2025" only when the year differs from the current
 * one — CLAUDE.md's "Dates: year shown only if != the current year" rule). `iso` is parsed at UTC
 * midnight and formatted in UTC, so the day shown is the day the row holds wherever the reader is:
 * unpinned, a reader west of Greenwich was shown the day before (« charged on Nov 4 » for a charge
 * of Nov 5), and the server and the browser could disagree (#1021).
 *
 * `yearShown`: the reader already has the year, as in a table under that year's own heading.
 */
export function formatShortDate(iso: string, locale: string, yearShown = false): string {
	const date = new Date(`${iso}T00:00:00.000Z`);
	const includeYear = !yearShown && date.getUTCFullYear() !== new Date().getUTCFullYear();
	return date.toLocaleDateString(locale, {
		day: 'numeric',
		month: 'short',
		year: includeYear ? 'numeric' : undefined,
		timeZone: 'UTC'
	});
}

/**
 * A moment as the reader's clock has it: « 24 déc., 09:30 », or its day alone. The year by
 * `formatShortDate`'s rule.
 */
export function formatMoment(at: Date | string, locale: string, part: 'time' | 'day' = 'time') {
	const date = new Date(at);
	const day = date.toLocaleDateString(locale, {
		day: 'numeric',
		month: 'short',
		year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined
	});
	return part === 'day'
		? day
		: `${day}, ${date.toLocaleTimeString(locale, { timeStyle: 'short' })}`;
}

/**
 * The UTC day of a stored moment, without its year (« 15 août »), as the remembered lists of Settings
 * write it: one memory, one date on every screen (#2025).
 */
export function formatDayAndMonth(at: string, locale: string): string {
	return new Date(at).toLocaleDateString(locale, {
		day: 'numeric',
		month: 'long',
		timeZone: 'UTC'
	});
}

/** Two days as one short range (« 7–13 déc. »), by `formatShortDate`'s rules. */
export function formatShortRange(from: string, to: string, locale: string): string {
	const [start, end] = [from, to].map((iso) => new Date(`${iso}T00:00:00.000Z`));
	const thisYear = new Date().getUTCFullYear();
	const includeYear = [start, end].some((date) => date.getUTCFullYear() !== thisYear);
	return new Intl.DateTimeFormat(locale, {
		day: 'numeric',
		month: 'short',
		year: includeYear ? 'numeric' : undefined,
		timeZone: 'UTC'
	}).formatRange(start, end);
}

const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Long month heading from a `yyyy-mm` period key ("2026-07" -> "juillet 2026"). Pins
 * `timeZone: 'UTC'`, like `formatShortDate` since #1021: the input has no day component, so it is
 * anchored at the 1st at UTC midnight, and a caller west of Greenwich would otherwise be shown the
 * PREVIOUS month.
 *
 * `month` is validated before it ever reaches `Date`/`Intl`: an out-of-range or malformed value
 * (`'2026-13'`, `''`) would otherwise surface as `RangeError: Invalid time value`, a message that
 * says nothing about which input caused it. A downstream caller building this from a URL query
 * string (a later task) needs a predictable, catchable failure rather than a generic engine
 * exception — so this throws its OWN `RangeError` with the offending value in the message, on
 * purpose, rather than silently falling back to a placeholder string that would hide a bad link.
 */
export function formatMonthLabel(month: string, locale: string): string {
	if (!MONTH_KEY_PATTERN.test(month)) {
		throw new RangeError(`formatMonthLabel: invalid month key "${month}", expected "yyyy-mm"`);
	}
	const date = new Date(`${month}-01T00:00:00.000Z`);
	return new Intl.DateTimeFormat(locale, {
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	}).format(date);
}

/** Consecutive months, first to last (« septembre – novembre 2026 »), or the one when they match. */
export function formatMonthRange(first: string, last: string, locale: string): string {
	const [start, end] = [first, last].map((month) => new Date(`${month}-01T00:00:00.000Z`));
	return new Intl.DateTimeFormat(locale, {
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	}).formatRange(start, end);
}

/**
 * A date the user is being asked to CHECK, not merely to read.
 *
 * ## Why this is not `formatShortDate`
 *
 * Two differences, both deliberate, both about verification rather than display.
 *
 * **The year is always shown.** `formatShortDate` suppresses it in the current year, which is right
 * for a list the reader is scanning. This date exists so someone can confirm that `03/04/2026`
 * really became 3 April 2026, and a year-less date cannot be checked against a statement.
 *
 * **The zone is pinned to UTC**, as in `formatShortDate` since #1021: the ISO
 * value is anchored at UTC midnight, so a reader west of Greenwich would otherwise be shown the PREVIOUS day
 * and would confirm a reading against a date the import never used. The pair's whole purpose is
 * that the two halves agree with what was stored.
 *
 * Pure: no clock, unlike `formatShortDate` above, so the same ISO value renders identically for
 * every reader in a given locale and a test does not depend on the year it runs in.
 */
export function formatReadingDate(iso: string, locale: string): string {
	return new Date(`${iso}T00:00:00.000Z`).toLocaleDateString(locale, {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	});
}
