import {
	detectRecurrence,
	type ForecastInputTransaction,
	type Recurrence
} from '$lib/domain/forecast';

const detected = new WeakMap<readonly ForecastInputTransaction[], Recurrence>();

/**
 * What recurs in `transactions`, looked for once per array: on the dashboard the forecast, the bills
 * and the changed charge each ask it of the same year, which `shareDashboardReads` hands them as the
 * same array. Held by that array alone, so it goes with the request that read it.
 */
export function recurrenceOf(transactions: readonly ForecastInputTransaction[]): Recurrence {
	const known = detected.get(transactions) ?? detectRecurrence(transactions);
	detected.set(transactions, known);
	return known;
}
