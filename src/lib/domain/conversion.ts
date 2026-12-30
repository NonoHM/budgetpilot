import { rateOn, type DatedRate } from './exchangeRate';
import type { RateLookup } from './transferPair';
import { sameDenomination, type Denomination } from './money';

/**
 * Converting an amount into the member's base currency (#1453), at the rate of the row's own date.
 *
 * Pure, and nothing it returns is stored: a converted figure is recomputed on every read from the
 * stored row and the stored rates (AGENTS.md, « Code style »). No rate is null, never 1:1: the
 * caller leaves the row out of the total and counts it (#746).
 */

/** Both rate stores, as `rateOn` reads them. */
export type Rates = { member: readonly DatedRate[]; reference: readonly DatedRate[] };

const RATE_SCALE = 6; // decimals the rate grammar allows (#1452)

/** A rate's decimal TEXT as an integer scaled by 10^6, exact. */
function scaled(rate: string): bigint {
	const [whole, fraction = ''] = rate.split('.');
	return BigInt(whole + fraction.padEnd(RATE_SCALE, '0'));
}

/**
 * `amount` minor units of `from` in minor units of `to`, both rates in units per EUR (the ECB's
 * quotation): amount ÷ fromRate × toRate, scaled by the exponent difference. Rounded half away from
 * zero, the rule Council Regulation (EC) 1103/97 art. 5 sets for euro conversions. Null when the
 * result is not a safe integer: refused, never clamped.
 */
export function convertMinor(
	amount: number,
	from: Denomination,
	to: Denomination,
	fromRate: string,
	toRate: string
): number | null {
	const shift = to.exponent - from.exponent;
	const numerator = BigInt(amount) * scaled(toRate) * 10n ** BigInt(Math.max(shift, 0));
	const denominator = scaled(fromRate) * 10n ** BigInt(Math.max(-shift, 0));
	const negative = numerator < 0n;
	const magnitude = negative ? -numerator : numerator;
	const rounded = (2n * magnitude + denominator) / (2n * denominator);
	const result = Number(negative ? -rounded : rounded);
	return Number.isSafeInteger(result) ? result : null;
}

// Security review F1 (ASVS V15.2.2): `rateOn` scans every rate it is given, and a read converts
// each row twice, so rows × rates held the process. Each store is sorted once per (Rates, currency)
// and searched by halves; `rateOn` still decides, handed the one candidate per store it would have
// picked itself (the latest on or before the date), so the rule keeps a single definition.
const sortedByCurrency = new WeakMap<
	Rates,
	Map<string, { member: DatedRate[]; reference: DatedRate[] }>
>();

/** The last rate dated on or before `date` in a list sorted by date, as a list of zero or one. */
function latestOnOrBefore(sorted: readonly DatedRate[], date: Date): DatedRate[] {
	let low = 0;
	let high = sorted.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if (sorted[mid].date <= date) low = mid + 1;
		else high = mid;
	}
	return low === 0 ? [] : [sorted[low - 1]];
}

export function findRate(rates: Rates, currency: string, date: Date) {
	let byCurrency = sortedByCurrency.get(rates);
	if (!byCurrency) sortedByCurrency.set(rates, (byCurrency = new Map()));
	let sorted = byCurrency.get(currency);
	if (!sorted) {
		const of = (list: readonly DatedRate[]) =>
			list
				.filter((r) => r.currency === currency)
				.sort((a, b) => a.date.getTime() - b.date.getTime());
		sorted = { member: of(rates.member), reference: of(rates.reference) };
		byCurrency.set(currency, sorted);
	}
	return rateOn(
		date,
		currency,
		latestOnOrBefore(sorted.member, date),
		latestOnOrBefore(sorted.reference, date)
	);
}

/**
 * THE predicate: the row's amount in the base on `date`, or null when either leg has no rate.
 * Every converting read and every left-out counter calls this one function, so a figure and the
 * notice under it cannot disagree about which rows had a rate.
 */
export function toBase(
	amount: number,
	row: Denomination,
	date: Date,
	base: Denomination,
	rates: Rates
): number | null {
	if (sameDenomination(row, base)) return amount;
	// #1500: one currency at another exponent (a row stored before #1451) needs no rate.
	if (row.currency === base.currency) return convertMinor(amount, row, base, '1', '1');
	const from = findRate(rates, row.currency, date);
	const to = findRate(rates, base.currency, date);
	if (!from || !to) return null;
	return convertMinor(amount, row, base, from.rate, to.rate);
}

/**
 * A row's parts in the base, adding up EXACTLY to the converted whole: each part is the difference
 * of two converted running sums, so rounding never creates or loses a minor unit (the split rule:
 * the parts are the truth for money). Null when the row has no rate.
 */
export function toBaseParts(
	parts: readonly number[],
	row: Denomination,
	date: Date,
	base: Denomination,
	rates: Rates
): number[] | null {
	if (sameDenomination(row, base)) return [...parts];
	const converted: number[] = [];
	let running = 0;
	let previous = 0;
	for (const part of parts) {
		running += part;
		const total = toBase(running, row, date, base, rates);
		if (total === null) return null;
		converted.push(total - previous);
		previous = total;
	}
	return converted;
}

/**
 * The rate in force for `currency` on an ISO day, memoised per (day, currency): what transfer
 * proposals read (#1455). Searched by halves like `toBase` (#1569), never a scan per row.
 */
export function rateLookupOf(rates: Rates): RateLookup {
	const seen = new Map<string, string | null>();
	return (isoDay, currency) => {
		const key = `${isoDay}|${currency}`;
		if (!seen.has(key)) {
			const found = findRate(rates, currency, new Date(`${isoDay}T00:00:00.000Z`));
			seen.set(key, found?.rate ?? null);
		}
		return seen.get(key)!;
	};
}

/**
 * Per currency in `codes`, the date of the first row in `rows` (sorted by date) that needs its rate
 * and finds none. A row in another currency needs its own rate and, when the base is not the euro,
 * the base's; `rateOn` decides each, as `toBase`, through the same search by halves (#1569).
 *
 * The member's rates are asked for one at a time (#1910): `newestTyped` gives the latest one dated
 * on or before a day. It keeps covering the rows after it until a newer ECB rate goes stale, so the
 * next is asked for only then.
 */
export async function oldestWaiting(
	rows: readonly { date: Date; currency: string }[],
	codes: readonly string[],
	base: string,
	reference: readonly DatedRate[],
	newestTyped: (currency: string, date: Date) => Promise<DatedRate | null>
): Promise<Map<string, Date>> {
	const firstWaiting = async (code: string) => {
		let rates: Rates = { member: [], reference };
		for (const row of rows) {
			if (row.currency !== code && code !== base) continue;
			if (findRate(rates, code, row.date)) continue;
			const typed = await newestTyped(code, row.date);
			if (!typed) return row.date;
			rates = { member: [typed], reference };
			if (!findRate(rates, code, row.date)) return row.date;
		}
		return null;
	};
	const found = await Promise.all(
		codes.map(async (code) => [code, await firstWaiting(code)] as const)
	);
	return new Map(found.filter((entry): entry is [string, Date] => entry[1] !== null));
}
