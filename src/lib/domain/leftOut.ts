import { sameDenomination, type Denomination } from './money';

/**
 * What a total left out because it was in another currency (#313, ruling #746 R3).
 *
 * A total in this application is in ONE currency, the member's totals currency. A row in any other
 * currency is never added at 1:1: it is left out of the figure, and the page counts it, so the
 * reader sees that the figure is partial instead of a number that looks exactly like a true one.
 * Until conversion exists (#1453) every foreign row is a row with no rate, so all of them land here.
 *
 * Pure, so client components and server loaders share one shape.
 */
export interface LeftOut {
	/** Rows (transactions, budgets, accounts) left out of the page's figures. */
	readonly count: number;
	/** Their currencies, sorted and unique, so the notice can name them. */
	readonly currencies: readonly string[];
}

export const NOTHING_LEFT_OUT: LeftOut = { count: 0, currencies: [] };

/** One currency code per row left out. */
export function leftOutOf(currencies: readonly string[]): LeftOut {
	return { count: currencies.length, currencies: [...new Set(currencies)].sort() };
}

/** Adds several pages' worth of left-out counts into one (a page reads more than one table). */
export function mergeLeftOut(...parts: readonly LeftOut[]): LeftOut {
	const currencies = new Set<string>();
	let count = 0;
	for (const part of parts) {
		count += part.count;
		for (const currency of part.currencies) currencies.add(currency);
	}
	return { count, currencies: [...currencies].sort() };
}

/**
 * Keeps the rows in `currency` and counts the others. The one in-memory door for a list of
 * rows that each carry their own currency (net worth accounts, snapshots).
 */
export function partitionByCurrency<T extends Denomination>(
	rows: readonly T[],
	currency: Denomination
): { counted: T[]; leftOut: LeftOut } {
	const counted: T[] = [];
	const others: string[] = [];
	for (const row of rows) {
		// The pair (#1451): the same code at another exponent is another unit, left out and counted.
		if (sameDenomination(row, currency)) counted.push(row);
		else others.push(row.currency);
	}
	return { counted, leftOut: leftOutOf(others) };
}
