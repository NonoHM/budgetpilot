import {
	detectRecurringFlows,
	getCadenceToleranceDays,
	groupTransactionsForRecurrence,
	median,
	wholeDaysBetween,
	type ForecastInputTransaction,
	type RecurringFlow
} from './forecast';
import {
	actionMatchesFlow,
	applyStreamExclusions,
	occurrenceActionWindowDays,
	type StreamActionInput
} from './upcomingBills';

/**
 * A confirmed recurring expense whose next charge arrived, on time, at an amount the stream never
 * had (#1021 candidate 2). The Insights card states the charge, its date and the usual amount,
 * never why: a price change, a plan change and a partial charge look the same in the rows.
 *
 * Pure: runs the same detector as Upcoming bills over the same window, so « the stream » here is
 * the one that card shows. Design note and its contradiction pass: #1021.
 */

export type ChangedChargeInputTransaction = ForecastInputTransaction & { transferPaired?: boolean };

export interface ChangedRecurringCharge {
	transactionId: string;
	/** Raw label of the charge; the server anonymizes it before it reaches a page. */
	label: string;
	category: string;
	date: string;
	/** Magnitude, unsigned. */
	amountCents: number;
	usualMinCents: number;
	usualMaxCents: number;
	/** How many charges the usual amounts were read from: the sentence names that window. */
	usualCount: number;
	/** The stream's charges then this one, oldest first: what the line links to. */
	transactionIds: string[];
}

// A charge outside [median / 2, 2 x median] is more likely another purchase behind the same
// label (a processor such as PayPal normalizes every merchant to one stream) than a new price.
// shortcut: a one-off inside the band still reads as a change; #1365 holds the options.
const MAX_CHANGE_RATIO = 2;

function excludedFromSpending(transaction: ChangedChargeInputTransaction): boolean {
	return (
		transaction.transferPaired === true ||
		transaction.nature === 'transfer' ||
		transaction.nature === 'investment'
	);
}

/**
 * The rule both surfaces share: the first charge after a confirmed expense stream's last one,
 * arrived on time, that joined no flow, at an amount within the ratio band. Null otherwise.
 */
function findChangedSuccessor(
	flow: RecurringFlow,
	groups: ReadonlyMap<string, readonly ChangedChargeInputTransaction[]>,
	claimed: ReadonlySet<string>,
	byId: ReadonlyMap<string, ChangedChargeInputTransaction>
): { charge: ChangedChargeInputTransaction; usualCents: number } | null {
	if (flow.direction !== 'expense' || flow.status !== 'confirmed') return null;
	if (flow.nature === 'transfer' || flow.nature === 'investment') return null;

	const next = (groups.get(flow.key) ?? [])
		.filter((transaction) => transaction.date > flow.lastDate)
		.sort((left, right) => left.date.localeCompare(right.date))[0];
	// « Changed » is the detector's own verdict: the charge joined no flow (pass 1, F3).
	if (!next || claimed.has(next.id) || excludedFromSpending(next)) return null;
	const offExpected = Math.abs(
		wholeDaysBetween(flow.lastDate, next.date) - flow.medianIntervalDays
	);
	if (offExpected > getCadenceToleranceDays(flow.cadence)) return null;

	const usualCents = median(flow.occurrenceIds.map((id) => Math.abs(byId.get(id)!.amountCents)));
	const amountCents = Math.abs(next.amountCents);
	if (amountCents > usualCents * MAX_CHANGE_RATIO || amountCents < usualCents / MAX_CHANGE_RATIO) {
		return null;
	}
	return { charge: next, usualCents };
}

/**
 * Upcoming bills (#1364): a stream's changed charge is that occurrence's payment, so the flow takes
 * it as its last occurrence. The occurrence then settles at the charged amount instead of reading
 * late, the stream stays live, and the next projection steps from the charge. Settles at once,
 * unlike the Insights line: if the usual charge posts too, it joins the flow and becomes the last
 * one, and the changed charge drops out. The usual amounts stay what they were: the rows cannot
 * tell a price change from a partial charge.
 */
export function absorbChangedCharges(
	flows: readonly RecurringFlow[],
	transactions: readonly ChangedChargeInputTransaction[]
): RecurringFlow[] {
	const claimed = new Set(flows.flatMap((flow) => flow.occurrenceIds));
	const groups = groupTransactionsForRecurrence(transactions);
	const byId = new Map(transactions.map((transaction) => [transaction.id, transaction]));

	const found = flows.map((flow) => findChangedSuccessor(flow, groups, claimed, byId)?.charge);
	const pickedBy = new Map<string, number>();
	for (const charge of found)
		if (charge) pickedBy.set(charge.id, (pickedBy.get(charge.id) ?? 0) + 1);

	return flows.map((flow, index) => {
		const charge = found[index];
		// Two streams of one label claiming the same charge contradict each other: settle neither.
		if (!charge || pickedBy.get(charge.id) !== 1) return flow;
		return {
			...flow,
			lastDate: charge.date,
			occurrenceIds: [...flow.occurrenceIds, charge.id]
		};
	});
}

export function findChangedRecurringCharge(input: {
	transactions: readonly ChangedChargeInputTransaction[];
	actions: readonly StreamActionInput[];
	monthStartIso: string;
	todayIso: string;
}): ChangedRecurringCharge | null {
	const { transactions, actions, monthStartIso, todayIso } = input;
	const flows = detectRecurringFlows(transactions);
	const claimed = new Set(flows.flatMap((flow) => flow.occurrenceIds));
	const groups = groupTransactionsForRecurrence(transactions);
	const byId = new Map(transactions.map((transaction) => [transaction.id, transaction]));

	let best: { change: number; charge: ChangedRecurringCharge } | null = null;

	for (const flow of applyStreamExclusions(flows, actions)) {
		const tolerance = getCadenceToleranceDays(flow.cadence);
		// The usual charge could still post until expected + tolerance; before that, a charge at a
		// new amount may be a second charge, and the line would be true for a day (pass 1, F2).
		if (wholeDaysBetween(flow.lastDate, todayIso) <= flow.medianIntervalDays + tolerance) continue;
		if (
			actions.some(
				(action) =>
					(action.kind === 'paid' || action.kind === 'ignore') &&
					action.dueDate !== null &&
					// The window Upcoming bills binds an action to an occurrence with (pass 2, B).
					Math.abs(wholeDaysBetween(flow.lastDate, action.dueDate) - flow.medianIntervalDays) <=
						occurrenceActionWindowDays(flow) &&
					actionMatchesFlow(action, flow)
			)
		)
			continue;

		const found = findChangedSuccessor(flow, groups, claimed, byId);
		// No upper bound needed: on time means on or before expected + tolerance, which the wait above
		// already put before today.
		if (!found || found.charge.date < monthStartIso) continue;

		const amountCents = Math.abs(found.charge.amountCents);
		const change = Math.abs(amountCents - found.usualCents);
		if (!best || change > best.change) {
			best = { change, charge: toCharge(flow, found.charge, amountCents) };
		}
	}

	return best?.charge ?? null;
}

function toCharge(
	flow: RecurringFlow,
	charge: ChangedChargeInputTransaction,
	amountCents: number
): ChangedRecurringCharge {
	return {
		transactionId: charge.id,
		label: charge.label,
		category: charge.category,
		date: charge.date,
		amountCents,
		usualMinCents: flow.minAmountCents,
		usualMaxCents: flow.maxAmountCents,
		usualCount: flow.occurrenceCount,
		transactionIds: [...flow.occurrenceIds, charge.id]
	};
}
