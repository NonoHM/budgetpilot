/**
 * Exchange rates by date (#1452). A rate is the number of units of a currency for 1 EUR, the way
 * the ECB publishes it, kept as the decimal TEXT it was written in: exact on every engine, and a
 * stored conversion stays a pure function of what is stored (AGENTS.md, « Code style »).
 */

/** A rate on a date for a currency, from either store. */
export type DatedRate = { date: Date; currency: string; rate: string };

export type RateSource = 'member' | 'ecb' | 'identity';
export type FoundRate = { rate: string; date: Date; source: RateSource };

/** The ECB quotes every rate against the euro, so EUR is the anchor, not a stored rate. */
export const ANCHOR_CURRENCY = 'EUR';

// Nine integer digits and six decimals cover every ECB rate since 1999 and every currency a member
// can type a rate for; zero is refused below because a conversion divides by it.
const RATE_GRAMMAR = /^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,6})?$/;

/** The rate as written, or null: no sign, no exponent, no comma, no padding, never zero. */
export function parseRate(text: string): string | null {
	return RATE_GRAMMAR.test(text) && /[1-9]/.test(text) ? text : null;
}

/**
 * A rate a member typed, read in their locale: in French one comma and no dot is the decimal. In
 * any other locale a comma could separate thousands, so it is refused rather than guessed.
 */
export function readTypedRate(text: string, locale: string): string | null {
	// One comma at most is replaced; the grammar refuses whatever is left.
	return parseRate(locale === 'fr' ? text.replace(',', '.') : text);
}

/** A stored rate as `readTypedRate` reads it in that locale, its decimals as they were typed. */
export const shownRate = (rate: string, locale: string): string =>
	locale === 'fr' ? rate.replace('.', ',') : rate;

const DAY_MS = 86_400_000;

/**
 * The rates one member can type (#1569): ten years of a daily rate in two currencies the ECB does
 * not publish, with room. Refused past it rather than trimmed, so every rates read stays bounded.
 */
export const MAX_MEMBER_RATES = 10_000;
/**
 * What a restore accepts: the write path counts then inserts, so submits in flight together at the
 * cap can each store one more, and the member's own export must still restore. Reads search by
 * halves (#1569), so an overshoot costs a log, not a scan.
 */
export const MAX_IMPORTED_MEMBER_RATES = MAX_MEMBER_RATES * 2;

/**
 * The longest an ECB rate is read past its date. The longest TARGET closure (Good Friday to Easter
 * Monday) leaves four days without a rate; a rate older than a week means the fetch stopped, and a
 * stale rate read as current would be a false figure.
 */
export const REFERENCE_RATE_MAX_AGE_DAYS = 7;

/**
 * The rate a conversion on `date` uses: the latest one dated on or before it, never after, from
 * either store; on the same date the member's wins. A rate the member typed then applies at any
 * age, until a newer ECB rate supersedes it. An ECB rate applies at most
 * {@link REFERENCE_RATE_MAX_AGE_DAYS} days: past that the fetch stopped, and the answer is null
 * rather than an older typed rate (contradiction pass 1452-note-1, F1). No rate is null, never 1:
 * the caller leaves the row out and counts it.
 */
export function rateOn(
	date: Date,
	currency: string,
	member: readonly DatedRate[],
	reference: readonly DatedRate[]
): FoundRate | null {
	if (currency === ANCHOR_CURRENCY) return { rate: '1', date, source: 'identity' };
	const latest = (rates: readonly DatedRate[]) =>
		rates
			.filter((r) => r.currency === currency && r.date <= date)
			.reduce<DatedRate | null>((best, r) => (!best || r.date > best.date ? r : best), null);

	const own = latest(member);
	const ecb = latest(reference);
	if (own && (!ecb || own.date >= ecb.date))
		return { rate: own.rate, date: own.date, source: 'member' };
	if (!ecb || date.getTime() - ecb.date.getTime() > REFERENCE_RATE_MAX_AGE_DAYS * DAY_MS)
		return null;
	return { rate: ecb.rate, date: ecb.date, source: 'ecb' };
}

export type ReferenceFile = 'daily' | '90d' | 'hist';

/** The most recent weekday on or before `date` (UTC): the last day the ECB could have published. */
function weekdayOnOrBefore(date: Date): Date {
	const back = { 0: 2, 6: 1 }[date.getUTCDay()] ?? 0;
	return new Date(date.getTime() - back * DAY_MS);
}

/**
 * Which ECB file one run asks for. The daily file holds one day, so it is asked for only when that
 * day is the single weekday missing; the 90-day file covers a longer gap; the history file is read
 * when a need is older than what is stored or than 90 days. TARGET holidays are not modelled: on
 * one, the daily file is asked for and brings the day before, which is already stored.
 */
export function planReferenceFetch(
	oldestNeeded: Date,
	stored: { first: Date; last: Date } | null,
	today: Date
): ReferenceFile | 'none' {
	const ninetyDaysAgo = today.getTime() - 90 * DAY_MS;
	// The history file starts on the date it needs to cover; a week of slack so a Monday need
	// finds the Friday before it.
	const from = oldestNeeded.getTime() - REFERENCE_RATE_MAX_AGE_DAYS * DAY_MS;
	if (!stored) return from < ninetyDaysAgo ? 'hist' : '90d';
	// Compared to the need itself, not to `from`: what a history run stores starts a week before
	// the need, so its first weekday is on or before it and the run is not asked for again.
	if (oldestNeeded < stored.first && stored.first > EARLIEST_REFERENCE_RATE) return 'hist';

	const expected = weekdayOnOrBefore(today);
	if (stored.last >= expected) return 'none';
	if (stored.last >= weekdayOnOrBefore(new Date(expected.getTime() - DAY_MS))) return 'daily';
	return stored.last.getTime() < ninetyDaysAgo ? 'hist' : '90d';
}

/** The first date the ECB published reference rates for. Nothing older exists to fetch. */
export const EARLIEST_REFERENCE_RATE = new Date('1999-01-04T00:00:00.000Z');
