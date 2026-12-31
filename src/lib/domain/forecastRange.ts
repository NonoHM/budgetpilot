import {
	addCalendarMonths,
	buildDenseDailyNetSeries,
	buildRealizedLedgerDays,
	computeResidualDailyCents,
	detectRecurringFlows,
	epochToIso,
	feedsCashFlowProjection,
	isReliableConfirmedFlow,
	projectCashFlow,
	toEpochDay,
	wholeDaysBetween,
	type CashFlowLedgerDay,
	type ForecastInputTransaction,
	type RecurringFlow
} from './forecast';
import { withDeclaredFlows, type DeclaredSchedule } from './scheduledTransactions';

/**
 * The end of the month as a range (#1194): the forecast is made again for past months, each with only
 * what was known on the same number of days before its end, and the range is how far the real
 * movements then fell from it. The smallest and largest amounts of each flow would only say what a
 * payment has cost, not how wrong the forecast gets.
 *
 * With n past months that behave like the next one, it falls between their two extremes n - 1 times
 * in n + 1 (split conformal prediction, order statistics): 71 % for 6 months, 85 % for 12. No bell
 * curve is assumed, and the replay on made-up households gave those rates (#1194).
 */
export const RANGE_MONTHS = 12;
export const MIN_RANGE_MONTHS = 6;
/** Three payments make a monthly flow: a month replayed with less past detects none. */
const MIN_PAST_MONTHS = 3;
/**
 * How far back recurring flows are detected from. 12 months is the floor for confirming a
 * quarterly cadence (4 occurrences) and the ceiling for what an annual cadence can ever reach
 * within this window (at most 2 occurrences — always 'tentative', see domain/forecast.spec.ts).
 */
export const FORECAST_LOOKBACK_MONTHS = 12;
/** A silence this short is never read as missing movements. */
const MIN_SILENCE_DAYS = 7;
/** A longer one is a statement never imported, not a habit to compare with. */
const MAX_SILENCE_DAYS = 31;
/** Movements times declarations: what one page load may replay, about half a second at most. */
const MAX_REPLAYED = 20_000;
const MAX_REPLAYED_PAIRS = 400_000;

const monthsBefore = (iso: string, months: number) =>
	addCalendarMonths(iso, -months, Number(iso.slice(8, 10)));

/** The first day a detector reads on `todayIso`. */
export function forecastLookbackStart(todayIso: string): string {
	const [year, month, day] = todayIso.split('-').map(Number);
	return new Date(Date.UTC(year, month - 1 - FORECAST_LOOKBACK_MONTHS, day))
		.toISOString()
		.slice(0, 10);
}

/** The first day `computeMonthEndRange` reads: the past of the oldest month it replays. */
export const rangeLookbackStart = (todayIso: string) =>
	monthsBefore(`${todayIso.slice(0, 7)}-01`, RANGE_MONTHS + FORECAST_LOOKBACK_MONTHS + 1);

export interface KnownHistory {
	/** Every movement of the lookback window, up to and including `todayIso`. */
	transactions: readonly ForecastInputTransaction[];
	detected: readonly RecurringFlow[];
	/** `detected` once the member's declarations took their place (`withDeclaredFlows`). */
	flows: readonly RecurringFlow[];
	todayIso: string;
	horizonDays: number;
	startingBalanceCents: number;
}

/** The projected days, `todayIso` first. The one projection, for today and for a replayed month. */
export function projectKnownHistory({
	transactions,
	detected,
	flows,
	todayIso,
	horizonDays,
	startingBalanceCents
}: KnownHistory): CashFlowLedgerDay[] {
	// Only reliable confirmed flows (>=3 occurrences AND confidence high/medium) ever feed the
	// projection math — a shaky confirmed flow shouldn't move the projected balance any more than
	// it should appear in a table claiming to list what was "included in the calculation". A
	// reliable flow that has gone quiet for longer than one tolerated cycle (`isStreamStale`, the
	// same B1 guard the upcoming-bills surfaces apply) is excluded here too: it is detected and
	// reliable, but it will never produce another payment, so projecting it would keep a cancelled
	// stream on the balance line after the bills surfaces have already stopped showing it.
	// `confirmedFlows` and the view's `feedsProjection` flag below both go through the single
	// `feedsCashFlowProjection` predicate, so the two can never independently drift apart.
	const reliableFlows = flows.filter(isReliableConfirmedFlow);
	const confirmedFlows = flows.filter((flow) => feedsCashFlowProjection(flow, todayIso));

	// Three cases for a flow's transactions, not two:
	//  - Reliable AND not stale: feeds the projection (`confirmedFlows` above) — its transactions
	//    leave the residual pool, or the projected event would double-count the same money.
	//  - Tentative or low-confidence (never reliable): never projected as discrete occurrences, so
	//    its activity must stay in the residual daily term — removing it too would make that money
	//    vanish from the forecast entirely (closing-audit finding: systematically optimistic for
	//    expenses).
	//  - Reliable AND stale: neither. Its whole defining property is that the activity has STOPPED,
	//    so leaving its past payments in the residual daily average would keep the forecast
	//    spending money the user no longer spends — the cancelled stream would still "include"
	//    itself through the back door, exactly what the stale-guard above must eliminate. Excluded
	//    from the residual pool via `reliableFlows` (not `confirmedFlows`, which already dropped the
	//    stale ones) so this exclusion happens regardless of staleness.
	//    Note that `computeResidualDailyCents` is a MEDIAN over ~52 weekly sums, not a mean: this
	//    exclusion is always correct for the POOL (the stale flow's transactions never reach it),
	//    but a stale stream whose payments occupied fewer than half the lookback's weeks may not
	//    have moved the resulting figure either way, guard or no guard — the exclusion still matters
	//    whenever it does move it, and for the residual pool's own correctness regardless.
	const recurringTransactionIds = new Set(
		[...reliableFlows, ...detected.filter((flow) => !flows.includes(flow))].flatMap(
			(flow) => flow.occurrenceIds
		)
	);
	const residualTransactions = transactions.filter(
		(transaction) => !recurringTransactionIds.has(transaction.id)
	);
	const dailySeries = buildDenseDailyNetSeries(
		residualTransactions,
		forecastLookbackStart(todayIso),
		todayIso
	);
	const residualDailyCents = computeResidualDailyCents(dailySeries);

	return projectCashFlow({
		confirmedFlows,
		residualDailyCents,
		startingBalanceCents,
		fromDate: todayIso,
		horizonDays
	}).days;
}

export type MonthEndRange =
	| {
			state: 'range';
			/** One bound per projected day, today first, both in the projection's own cents. */
			lowCents: number[];
			highCents: number[];
			/** How many past months it was measured on. */
			months: number;
	  }
	| { state: 'too-few-months' }
	| { state: 'too-many-movements' }
	| { state: 'balance-behind' | 'movements-behind'; since: string };

export interface MonthEndRangeInput {
	/** Every movement since `rangeLookbackStart`, up to and including `todayIso`. */
	transactions: readonly ForecastInputTransaction[];
	schedules: readonly DeclaredSchedule[];
	todayIso: string;
	/** The projected balance of each day, from today to the last day of the month. */
	projectedCents: readonly number[];
	/** The day of the starting balance when movements came after it, else null. */
	balanceBehindSince: string | null;
}

/**
 * Whether the movements before `forecastLookbackStart` can change the answer, asked with the last
 * twelve months alone in `transactions`: a page then reads its second year only when it counts
 * (#1902). They cannot where no range is asked, where the balance is behind, or where the year alone
 * is past the limit, unless its own silences say the movements are behind: an older, longer silence
 * would then say they are not.
 */
export function rangeNeedsOlderPast(input: MonthEndRangeInput): boolean {
	if (input.projectedCents.length < 2) return false;
	const refused = refusedRange(input, byDate(input.transactions));
	return refused === null || refused.state === 'movements-behind';
}

const byDate = (transactions: readonly ForecastInputTransaction[]) =>
	[...transactions].sort((left, right) => left.date.localeCompare(right.date));

/** Why no past month is replayed, or null when they are. */
function refusedRange(
	{ schedules, todayIso, balanceBehindSince }: MonthEndRangeInput,
	known: readonly ForecastInputTransaction[]
): MonthEndRange | null {
	// Each replayed month knew every movement up to its day. A current month that does not is not
	// one of them, and no gap measured on them says how wrong it is.
	if (balanceBehindSince) return { state: 'balance-behind', since: balanceBehindSince };
	const lastDate = known.at(-1)?.date;
	if (lastDate && wholeDaysBetween(lastDate, todayIso) > longestSilenceDays(known)) {
		return { state: 'movements-behind', since: lastDate };
	}
	return known.length > MAX_REPLAYED || known.length * schedules.length > MAX_REPLAYED_PAIRS
		? { state: 'too-many-movements' }
		: null;
}

/** The range of each day up to the end of the month, why there is none, or null: nothing to add. */
export function computeMonthEndRange(input: MonthEndRangeInput): MonthEndRange | null {
	const { transactions, schedules, todayIso, projectedCents } = input;
	const horizonDays = projectedCents.length - 1;
	if (horizonDays < 1) return null;
	const known = byDate(transactions);
	const refused = refusedRange(input, known);
	if (refused) return refused;

	const gaps = replayGaps(known, schedules, todayIso, horizonDays);
	if (gaps.length < MIN_RANGE_MONTHS) return { state: 'too-few-months' };

	// The projection itself is always inside: a line outside its own range reads as an error, and
	// a wider range is never wrong more often.
	const lowCents = projectedCents.map(
		(cents, day) => cents + Math.min(0, ...gaps.map((g) => g[day]))
	);
	const highCents = projectedCents.map(
		(cents, day) => cents + Math.max(0, ...gaps.map((g) => g[day]))
	);
	if (lowCents[horizonDays] === highCents[horizonDays]) return null;
	return { state: 'range', lowCents, highCents, months: gaps.length };
}

function longestSilenceDays(sorted: readonly ForecastInputTransaction[]): number {
	const silences = sorted
		.slice(1)
		.map((row, index) => wholeDaysBetween(sorted[index].date, row.date))
		.filter((days) => days <= MAX_SILENCE_DAYS);
	return silences.reduce((longest, days) => Math.max(longest, days), MIN_SILENCE_DAYS);
}

/**
 * For each past month whose movements are known, real minus projected, day by day. A month with none,
 * or with none in one of the three before it, was never imported: replayed, it would be nothing against
 * nothing, a perfect forecast that never happened.
 */
function replayGaps(
	sorted: readonly ForecastInputTransaction[],
	schedules: readonly DeclaredSchedule[],
	todayIso: string,
	horizonDays: number
): number[][] {
	const gaps: number[][] = [];
	const monthsWithMovements = new Set(sorted.map((row) => row.date.slice(0, 7)));
	const hasOwnPast = (endIso: string) =>
		Array.from({ length: MIN_PAST_MONTHS + 1 }, (_, back) => monthsBefore(endIso, back)).every(
			(day) => monthsWithMovements.has(day.slice(0, 7))
		);
	for (let back = 1; back <= RANGE_MONTHS; back++) {
		const endIso = addCalendarMonths(todayIso, -back, 31);
		// The same number of days LEFT, not the same day: what is still to come is what is missed.
		const replayedIso = epochToIso(toEpochDay(endIso) - horizonDays);
		if (!hasOwnPast(endIso)) continue;

		const from = forecastLookbackStart(replayedIso);
		const transactions = sorted.filter((row) => row.date >= from && row.date <= replayedIso);
		const detected = detectRecurringFlows(transactions);
		const flows = withDeclaredFlows(
			detected,
			schedules.filter((schedule) => schedule.createdDate <= replayedIso),
			transactions,
			replayedIso
		);
		const projected = projectKnownHistory({
			transactions,
			detected,
			flows,
			todayIso: replayedIso,
			horizonDays,
			startingBalanceCents: 0
		});
		const real = buildRealizedLedgerDays(
			sorted.filter((row) => row.date > replayedIso && row.date <= endIso),
			0,
			endIso,
			horizonDays
		);
		// The real days are anchored on their last one: the first brings both to the same start.
		gaps.push(
			real.map(
				(day, index) => day.balanceCents - real[0].balanceCents - projected[index].balanceCents
			)
		);
	}
	return gaps;
}

/**
 * The bounds as a person reads them: outward to a round amount, a tenth of the width at most and never
 * under one unit. Cents on a range claim a precision it does not have.
 */
export function roundRangeOutward(
	lowCents: number,
	highCents: number,
	exponent: number
): [number, number] {
	let step = 10 ** exponent;
	while (step * 100 <= highCents - lowCents) step *= 10;
	// `|| 0`: a negative bound rounded up to zero is -0, which a formatter shows as « -0 ».
	return [Math.floor(lowCents / step) * step, Math.ceil(highCents / step) * step || 0];
}

/** How many times in ten the end of the month falls inside, rounded down (see `RANGE_MONTHS`). */
export const timesInTen = (months: number) => Math.floor((10 * (months - 1)) / (months + 1));
