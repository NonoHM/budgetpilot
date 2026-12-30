import { prisma } from '$lib/server/db';
import { toBase, toBaseParts, type Rates } from '$lib/domain/conversion';
import {
	ANCHOR_CURRENCY,
	REFERENCE_RATE_MAX_AGE_DAYS,
	type DatedRate
} from '$lib/domain/exchangeRate';
import { leftOutOf, mergeLeftOut, NOTHING_LEFT_OUT, type LeftOut } from '$lib/domain/leftOut';
import { sameDenomination, type Denomination } from '$lib/domain/money';

/**
 * Reads converted into the member's base currency (#1453). Nothing here writes: a converted amount
 * exists only in the figure being computed (R4, a stored figure is a pure function of stored data).
 */

/** What a page's figures did with rows in another currency: converted at their date, or left out. */
export interface Coverage {
	readonly converted: LeftOut;
	readonly leftOut: LeftOut;
}

export const NOTHING_FOREIGN: Coverage = { converted: NOTHING_LEFT_OUT, leftOut: NOTHING_LEFT_OUT };

export function mergeCoverage(...parts: readonly Coverage[]): Coverage {
	return {
		converted: mergeLeftOut(...parts.map((part) => part.converted)),
		leftOut: mergeLeftOut(...parts.map((part) => part.leftOut))
	};
}

const DAY_MS = 86_400_000;

/** The UTC calendar day of an instant: rows are dated by day, so a balance taken at an instant is
 *  converted on its day and the 7-day reach of an ECB rate means the same for both. */
export function utcDay(at: Date): Date {
	return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

const select = { date: true, currency: true, rate: true } as const;

/**
 * The ECB's rates `rateOn` can consult for days in [from, to]: from a week before `from`, the
 * furthest back it looks for one, and the newest older than that.
 */
export async function loadReferenceRates(
	codes: readonly string[],
	from: Date,
	to: Date
): Promise<DatedRate[]> {
	const reach = new Date(from.getTime() - REFERENCE_RATE_MAX_AGE_DAYS * DAY_MS);
	const [window, ...before] = await Promise.all([
		prisma.referenceRate.findMany({
			where: { currency: { in: [...codes] }, date: { gte: reach, lte: to } },
			select
		}),
		// The newest ECB rate older than the window, per currency: `rateOn` must see a STALE rate to
		// know it is stale, or an older typed rate would win in its place (#1452 F1; contradiction
		// pass 1453-note, F1). Without it the read and the counter, which read different windows,
		// disagree about one row.
		...codes.map((currency) =>
			prisma.referenceRate.findFirst({
				where: { currency, date: { lt: reach } },
				orderBy: { date: 'desc' },
				select
			})
		)
	]);
	return [...window, ...before.filter((row) => row !== null)];
}

/**
 * Every rate `toBase` can consult for rows of `currencies` dated in [from, to]: the member's own
 * (any age, as `rateOn` reads them; scoped by `userId` in the same where) and the ECB's. The base's
 * own leg is included.
 */
export async function loadRates(
	userId: string,
	currencies: Iterable<string>,
	base: Denomination,
	from: Date,
	to: Date
): Promise<Rates> {
	const codes = [...new Set([...currencies, base.currency])].filter((c) => c !== ANCHOR_CURRENCY);
	if (codes.length === 0) return { member: [], reference: [] };
	const [member, reference] = await Promise.all([
		prisma.memberRate.findMany({
			where: { userId, currency: { in: codes }, date: { lte: to } },
			select
		}),
		loadReferenceRates(codes, from, to)
	]);
	return { member, reference };
}

/** Today's calendar day in UTC, as `utcDay`. */
export const todayUtc = () => utcDay(new Date());

type Foreign = Denomination & { date: Date };

/** The rates for a set of rows, over their own date span. */
async function ratesFor(userId: string, rows: readonly Foreign[], base: Denomination) {
	const foreign = rows.filter((row) => !sameDenomination(row, base));
	if (foreign.length === 0) return { foreign, rates: { member: [], reference: [] } as Rates };
	// No spread: past the engine's argument limit `Math.min(...times)` throws (security review F2).
	let first = Infinity;
	let last = -Infinity;
	for (const row of foreign) {
		first = Math.min(first, row.date.getTime());
		last = Math.max(last, row.date.getTime());
	}
	const rates = await loadRates(
		userId,
		foreign.map((row) => row.currency),
		base,
		new Date(first),
		new Date(last)
	);
	return { foreign, rates };
}

type Convertible = Foreign & { amountCents: number; splits?: readonly { amountCents: number }[] };

/** What the bank said, kept on a converted row: streams are grouped on it (recurrence.ts). */
export type Original = { amountCents: number; currency: string };

/**
 * Rows read in their own currency, returned in the base: amount and parts converted at the row's
 * date, each converted row carrying its `original`, and the rows with no rate dropped and counted.
 * The rows' own pair is replaced by the base, so nothing downstream can add the result to anything
 * but the base.
 */
export async function convertRows<T extends Convertible>(
	userId: string,
	rows: readonly T[],
	base: Denomination
): Promise<{ rows: Array<T & { original?: Original }>; dropped: T[]; coverage: Coverage }> {
	const { rates } = await ratesFor(userId, rows, base);
	const out: Array<T & { original?: Original }> = [];
	const converted: string[] = [];
	const dropped: T[] = [];
	for (const row of rows) {
		if (sameDenomination(row, base)) {
			out.push(row);
			continue;
		}
		const amountCents = toBase(row.amountCents, row, row.date, base, rates);
		const parts = row.splits
			? toBaseParts(
					row.splits.map((split) => split.amountCents),
					row,
					row.date,
					base,
					rates
				)
			: [];
		if (amountCents === null || parts === null) {
			dropped.push(row);
			continue;
		}
		converted.push(row.currency);
		out.push({
			...row,
			currency: base.currency,
			exponent: base.exponent,
			amountCents,
			...(row.splits
				? { splits: row.splits.map((split, i) => ({ ...split, amountCents: parts[i] })) }
				: {}),
			original: { amountCents: row.amountCents, currency: row.currency }
		});
	}
	return {
		rows: out,
		dropped,
		coverage: {
			converted: leftOutOf(converted),
			leftOut: leftOutOf(dropped.map((row) => row.currency))
		}
	};
}

/**
 * Balances (net worth accounts, the forecast's anchor) in the base on the UTC day of `at`: the same
 * predicate as `convertRows`, at one date for every row. A balance with no rate is dropped and
 * counted, as a row is.
 */
export async function convertBalances<T extends Denomination & { balanceCents: number }>(
	userId: string,
	rows: readonly T[],
	base: Denomination,
	at: Date
): Promise<{ rows: T[]; coverage: Coverage }> {
	const day = utcDay(at);
	const { rows: converted, coverage } = await convertRows(
		userId,
		rows.map((row) => ({
			row,
			currency: row.currency,
			exponent: row.exponent,
			date: day,
			amountCents: row.balanceCents
		})),
		base
	);
	return {
		rows: converted.map((c) => ({
			...c.row,
			currency: c.currency,
			exponent: c.exponent,
			balanceCents: c.amountCents
		})),
		coverage
	};
}
