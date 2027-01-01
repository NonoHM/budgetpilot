import type { TransactionKind } from '$lib/domain/transaction';
import type { Amount, Outside } from './card';

/**
 * WHAT THE APP DRAWS AND THE MODEL IS NOT TOLD (#1995). A card's `data` goes to the model; its chart
 * goes to the window alone. Ninety days of balances would fill the prompt, and each one would become
 * a figure the sentence may state (`Facts`, `card.ts`).
 *
 * It repeats the card's own figures: months add up to its totals, a curve ends where it says. The
 * window picks the drawing from the tool and from `kind`, never from what the model wrote.
 */
export type Chart =
	/** `get_totals`, when there are three to twelve months to draw: none before the member's first
	 *  transaction, and none to come after the last that holds one. So it follows from no argument: read `kind`. */
	| {
			kind: 'months';
			months: ({ month: string; transactions: number } & MonthSums)[];
			/** Over the months that are finished, and how many they are. None when the card leaves rows out. */
			average?: { months: number } & MonthSums;
			/** The monthly budget of this category as it is set today: no earlier amount is kept. */
			limit?: Amount;
	  }
	/** `get_totals` with fewer months to draw: the same days of both periods, which can be fewer than the
	 *  card's while the period is running. */
	| { kind: 'before'; period: DaySums; before: DaySums }
	/** `get_budgets` for one category: how many transactions it counts, and the largest. */
	| {
			kind: 'rows';
			transactions: number;
			largest: { date: string; label: Outside; amount: Amount }[];
	  }
	/** `get_forecast`, from today on, with what is planned each day. */
	| {
			kind: 'balance';
			days: {
				date: string;
				balance: Amount;
				planned?: { label: Outside; kind: TransactionKind; amount: Amount }[];
			}[];
	  }
	/** `get_net_worth` over a period: where it started, then the end of each month. */
	| { kind: 'worth'; points: { date: string; total: Amount }[] };

/** One side is left out when the question asked for the other alone. */
export interface MonthSums {
	spent?: Amount;
	received?: Amount;
}
export interface DaySums extends MonthSums {
	from: string;
	to: string;
}
