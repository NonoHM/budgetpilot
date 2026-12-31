import { describe, expect, it } from 'vitest';
import type { StreamActionInput } from './upcomingBills';
import { normalizeStoredRecurringLabel } from './recurrence';
import {
	findChangedRecurringCharge,
	type ChangedChargeInputTransaction
} from './changedRecurringCharge';

// #1021 candidate 2: a confirmed recurring expense whose next charge arrives, on time, at an
// amount the stream never had. Every case runs through the production detector, so the stream
// these tests reason about is the one the Upcoming bills card shows.

const TODAY = '2026-11-20';
const MONTH_START = '2026-11-01';

let nextId = 0;
function tx(
	date: string,
	amountCents: number,
	overrides: Partial<ChangedChargeInputTransaction> = {}
): ChangedChargeInputTransaction {
	nextId += 1;
	return {
		id: `tx-${nextId}`,
		date,
		label: 'NETFLIX.COM',
		amountCents,
		category: 'Abonnements',
		type: amountCents >= 0 ? 'income' : 'expense',
		nature: amountCents >= 0 ? 'income' : 'spending',
		...overrides
	};
}

/** Three monthly charges of 13.49 on the 5th: a confirmed stream, last seen 2026-10-05. */
function usualStream(overrides: Partial<ChangedChargeInputTransaction> = {}) {
	return [
		tx('2026-08-05', -1349, overrides),
		tx('2026-09-05', -1349, overrides),
		tx('2026-10-05', -1349, overrides)
	];
}

function find(transactions: ChangedChargeInputTransaction[], actions: StreamActionInput[] = []) {
	return findChangedRecurringCharge({
		transactions,
		actions,
		monthStartIso: MONTH_START,
		todayIso: TODAY
	});
}

describe('findChangedRecurringCharge (#1021 candidate 2)', () => {
	it('states the new charge, its date and the usual range when the next charge arrives at a new amount', () => {
		const stream = usualStream();
		const changed = tx('2026-11-05', -1599);
		expect(find([...stream, changed])).toEqual({
			transactionId: changed.id,
			label: 'NETFLIX.COM',
			category: 'Abonnements',
			date: '2026-11-05',
			amountCents: 1599,
			usualMinCents: 1349,
			usualMaxCents: 1349,
			usualCount: 3,
			// The stream's charges and the new one: the evidence the line links to.
			transactionIds: [...stream.map((transaction) => transaction.id), changed.id]
		});
	});

	it('states a lower charge the same way: the app cannot tell a price change from a partial charge', () => {
		expect(find([...usualStream(), tx('2026-11-05', -999)])?.amountCents).toBe(999);
	});

	it('says nothing when the charge is within the stream tolerance (it joins the stream)', () => {
		// 13.49 + 1.00 is the detector's minimum tolerance: the same charge, not a changed one.
		expect(find([...usualStream(), tx('2026-11-05', -1449)])).toBeNull();
	});

	it('says nothing when the usual charge also arrived: a second charge is not a changed one', () => {
		expect(find([...usualStream(), tx('2026-11-04', -1599), tx('2026-11-05', -1349)])).toBeNull();
	});

	it('says nothing for a charge far from the expected date (a one-off at the same merchant)', () => {
		// Expected 2026-11-04 or 05; the monthly cadence tolerates a few days, not two weeks.
		expect(find([...usualStream(), tx('2026-11-19', -1599)])).toBeNull();
	});

	it('says nothing when the change was last month: the line is about this month', () => {
		const stream = [tx('2026-07-05', -1349), ...usualStream().slice(0, 2)];
		// Last usual charge 2026-09-05, changed on 2026-10-05, nothing since: only the month bound
		// silences it (a second 15.99 would form a stream of its own and claim it).
		expect(find([...stream, tx('2026-10-05', -1599)])).toBeNull();
	});

	it('says nothing on a tentative stream of two charges', () => {
		expect(
			find([tx('2026-09-05', -1349), tx('2026-10-05', -1349), tx('2026-11-05', -1599)])
		).toBeNull();
	});

	it('says nothing when the member excluded the stream from Upcoming bills', () => {
		const stream = usualStream();
		const exclusion: StreamActionInput = {
			id: 'action-1',
			kind: 'exclude',
			direction: 'expense',
			normalizedLabel: normalizeStoredRecurringLabel('NETFLIX.COM'),
			anchorTransactionIds: stream.map((transaction) => transaction.id),
			dueDate: null
		};
		expect(find([...stream, tx('2026-11-05', -1599)], [exclusion])).toBeNull();
	});

	it('says nothing for a refund from the merchant (income, never a low charge)', () => {
		expect(find([...usualStream(), tx('2026-11-05', 1349)])).toBeNull();
	});

	it('says nothing when the charge belongs to a second stream at the same merchant', () => {
		const second = [
			tx('2026-08-04', -1999),
			tx('2026-09-04', -1999),
			tx('2026-10-04', -1999),
			tx('2026-11-04', -1999)
		];
		expect(find([...usualStream(), ...second])).toBeNull();
	});

	it('says nothing for a transfer, by nature or as a confirmed pair leg', () => {
		const transfer = { nature: 'transfer' as const };
		expect(find([...usualStream(transfer), tx('2026-11-05', -1599, transfer)])).toBeNull();
		// A transfer stream stays one when a single charge was set to spending by hand.
		expect(find([...usualStream(transfer), tx('2026-11-05', -1599)])).toBeNull();
		const paired = { transferPaired: true };
		expect(find([...usualStream(), tx('2026-11-05', -1599, paired)])).toBeNull();
	});

	it('says nothing for a charge dated after today (the wait for the usual charge covers it)', () => {
		expect(
			findChangedRecurringCharge({
				transactions: [...usualStream(), tx('2026-11-05', -1599)],
				actions: [],
				monthStartIso: MONTH_START,
				todayIso: '2026-11-03'
			})
		).toBeNull();
	});

	it('says nothing for a charge more than twice or less than half the usual one (pass 1, F1)', () => {
		// A processor label (PAYPAL) normalizes every merchant behind it to one stream.
		const paypal = { label: 'PAYPAL *SPOTIFY' };
		const stream = [
			tx('2026-08-12', -699, paypal),
			tx('2026-09-12', -699, paypal),
			tx('2026-10-12', -699, paypal)
		];
		expect(find([...stream, tx('2026-11-11', -1399, paypal)])).toBeNull();
		expect(find([...stream, tx('2026-11-11', -349, paypal)])).toBeNull();
		expect(find([...stream, tx('2026-11-11', -1398, paypal)])?.amountCents).toBe(1398);
	});

	it('waits until the usual charge can no longer arrive (pass 1, F2)', () => {
		// Expected 2026-11-04 (10-05 + 30.5 days), monthly tolerance 5 days: the usual charge may
		// still post until 2026-11-09, so a charge on 11-03 is not yet a changed one.
		const at = (todayIso: string) =>
			findChangedRecurringCharge({
				transactions: [...usualStream(), tx('2026-11-03', -1599)],
				actions: [],
				monthStartIso: MONTH_START,
				todayIso
			});
		expect(at('2026-11-09')).toBeNull();
		expect(at('2026-11-10')?.amountCents).toBe(1599);
	});

	it('says nothing when the member already marked that occurrence paid or ignored (pass 1, F5)', () => {
		const stream = usualStream();
		for (const kind of ['paid', 'ignore'] as const) {
			const action: StreamActionInput = {
				id: `action-${kind}`,
				kind,
				direction: 'expense',
				normalizedLabel: normalizeStoredRecurringLabel('NETFLIX.COM'),
				anchorTransactionIds: stream.map((transaction) => transaction.id),
				dueDate: '2026-11-05'
			};
			expect(find([...stream, tx('2026-11-05', -1599)], [action])).toBeNull();
		}
	});

	it('still shows a change when the payment marked is another one of the same label (#1841)', () => {
		const other = ['2026-08-03', '2026-09-03', '2026-10-03'].map((date) => tx(date, -4999));
		const paidOther: StreamActionInput = {
			id: 'action-other',
			kind: 'paid',
			direction: 'expense',
			normalizedLabel: normalizeStoredRecurringLabel('NETFLIX.COM'),
			anchorTransactionIds: other.map((transaction) => transaction.id),
			dueDate: '2026-11-03'
		};
		const rows = [...usualStream(), tx('2026-11-05', -1599), ...other];
		expect(find(rows, [paidOther])?.amountCents).toBe(1599);
	});

	it('reads a paid action with the window Upcoming bills binds it with, not the cadence tolerance', () => {
		// Expected 2026-11-04; a due date of 2026-11-13 is 9 days off: past the 5-day monthly
		// tolerance, inside occurrenceActionWindowDays (half the interval), so Upcoming bills shows
		// this occurrence settled and the line must not contradict it (pass 2, B).
		const stream = usualStream();
		const action: StreamActionInput = {
			id: 'action-far',
			kind: 'paid',
			direction: 'expense',
			normalizedLabel: normalizeStoredRecurringLabel('NETFLIX.COM'),
			anchorTransactionIds: stream.map((transaction) => transaction.id),
			dueDate: '2026-11-13'
		};
		expect(find([...stream, tx('2026-11-05', -1599)], [action])).toBeNull();
	});

	// Pass 3, C: Upcoming bills centres a paid action on the projected date (the stream's most common
	// day), the line on lastDate + median. On a stream whose last charge left its usual day the two
	// centres differ, but the line can only show once today and the charge share a month past
	// expected + tolerance, which puts the charge nearer the NEXT projected occurrence than the one
	// the member marked. Both halves pinned, so the dispute is a measurement.
	it('does not restate a charge for the occurrence the member marked paid on an off-day stream', () => {
		const stream = [
			tx('2026-07-15', -1349),
			tx('2026-08-15', -1349),
			tx('2026-09-15', -1349),
			tx('2026-10-15', -1349),
			tx('2026-10-31', -1349)
		];
		const paidNov15: StreamActionInput = {
			id: 'action-nov15',
			kind: 'paid',
			direction: 'expense',
			normalizedLabel: normalizeStoredRecurringLabel('NETFLIX.COM'),
			anchorTransactionIds: stream.map((transaction) => transaction.id),
			dueDate: '2026-11-15'
		};
		// The pass's charge, 2026-11-30: never shown, whatever the action (the month and the wait).
		for (const todayIso of ['2026-11-30', '2026-12-06'])
			expect(
				findChangedRecurringCharge({
					transactions: [...stream, tx('2026-11-30', -1599)],
					actions: [paidNov15],
					monthStartIso: `${todayIso.slice(0, 7)}-01`,
					todayIso
				})
			).toBeNull();
		// A charge on 2026-12-01 is the December occurrence's (projected 12-15): Nov 15's payment
		// does not answer it, so the line shows, and Upcoming bills shows Nov 15 settled. No clash.
		expect(
			findChangedRecurringCharge({
				transactions: [...stream, tx('2026-12-01', -1599)],
				actions: [paidNov15],
				monthStartIso: '2026-12-01',
				todayIso: '2026-12-06'
			})?.amountCents
		).toBe(1599);
	});

	it('names the charge whose change is largest when two streams changed', () => {
		const gym = { label: 'BASIC FIT', category: 'Sport' };
		const transactions = [
			...usualStream(),
			tx('2026-11-05', -1599),
			tx('2026-08-10', -2999, gym),
			tx('2026-09-10', -2999, gym),
			tx('2026-10-10', -2999, gym),
			tx('2026-11-10', -3999, gym)
		];
		expect(find(transactions)?.label).toBe('BASIC FIT');
	});
});
