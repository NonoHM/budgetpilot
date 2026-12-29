import { addCalendarMonths } from './forecast';
import {
	MAX_LOAN_RATE_PPM,
	loanBalanceAt,
	loanPaymentsBefore,
	loanSchedule,
	ratePpmFor,
	type LoanPayment,
	type LoanTerms
} from './loan';
import type { Denomination } from './money';
import { parseNetWorthBalanceCents, type NetWorthSnapshotPoint } from './netWorth';
import { isStorableIsoDate, isTooFarAhead } from './transaction';

/**
 * A debt repaid by a loan (#191): how its balance goes down between two balances entered, and how
 * the few figures a member types become its terms. The terms are frozen on the balance they start
 * from, so a later change never redraws what came before it.
 */
export interface TrackedBalance {
	balanceCents: number;
	capturedAt: Date;
	loan: LoanTerms | null;
}

/**
 * Where a member's curve stops working payments out: 160 mortgages of 25 years. Every balance ever
 * entered can carry a loan, so without it a stored history could hold the whole server.
 */
export const MAX_LOAN_POINTS = 50_000;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

function dayAfter(date: Date): string {
	return isoDay(new Date(date.getTime() + 86_400_000));
}

function owedOn({ balanceCents, day, terms }: LoanStanding, on: string) {
	const paid = loanPaymentsBefore(balanceCents, day, terms, dayAfter(new Date(on)));
	return paid.at(-1)?.balanceCents ?? balanceCents;
}

/** What is owed now: the balance entered, less the payments due since. */
export function estimatedBalance(
	{ balanceCents, capturedAt, loan }: TrackedBalance,
	now: Date
): number {
	if (!loan) return balanceCents;
	return owedOn({ balanceCents, day: isoDay(capturedAt), terms: loan }, isoDay(now));
}

/**
 * Every balance entered, with one more after each payment due since, for `buildNetWorthTimeline`.
 * It goes through the same payments as `estimatedBalance`, so the curve ends on the headline. A
 * payment stops counting on the day of the account's next balance, which already holds it. Past
 * `MAX_LOAN_POINTS`, the oldest balances are drawn as they were entered.
 */
export function withLoanPayments<T extends NetWorthSnapshotPoint & TrackedBalance>(
	snapshots: readonly T[],
	deletedAtByAccount: ReadonlyMap<string, Date>,
	now: Date
): T[] {
	const nextOf = new Map<string, Date>();
	const rows: T[][] = [];
	let points = 0;
	// From the last to the first, so each balance knows the one after it.
	const inOrder = [...snapshots].sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
	for (const snapshot of inOrder.reverse()) {
		const next = nextOf.get(snapshot.accountId);
		nextOf.set(snapshot.accountId, snapshot.capturedAt);
		const closed = deletedAtByAccount.get(snapshot.accountId);
		const own = [snapshot];
		if (snapshot.loan && points < MAX_LOAN_POINTS) {
			const { balanceCents, capturedAt, loan } = snapshot;
			// Not past the day it was closed, or a closed account would cost all its payments to draw none.
			const end = closed && closed < now ? closed : now;
			const until = next && next < end ? isoDay(next) : dayAfter(end);
			const due = loanPaymentsBefore(balanceCents, isoDay(capturedAt), loan, until);
			points += due.length;
			for (const payment of due) {
				// Midday, as a balance entered for a past day. Today's cannot be later than now.
				const noon = new Date(`${payment.date}T12:00:00Z`);
				const at = noon > now ? now : noon;
				if (closed && at >= closed) break;
				own.push({ ...snapshot, balanceCents: payment.balanceCents, capturedAt: at });
			}
		}
		rows.push(own);
	}
	return rows.reverse().flat();
}

export interface LoanOutlook {
	/** What is owed once today's payment is made. */
	leftCents: number;
	coming: LoanPayment[];
	/** The day of the last payment, past or to come. */
	end: string;
	/** Interest left to pay. */
	interestCents: number;
}

/** Where a loan stands on `today` and what is left of it. Null when its terms never repay it. */
export function loanOutlook(
	from: { balanceCents: number; day: string },
	terms: LoanTerms,
	today: string
): LoanOutlook | null {
	const schedule = loanSchedule(from.balanceCents, from.day, terms);
	if (!schedule) return null;
	const coming = schedule.filter((payment) => payment.date > today);
	return {
		leftCents: loanBalanceAt(from.balanceCents, schedule, today),
		coming,
		end: schedule.at(-1)?.date ?? from.day,
		interestCents: coming.reduce((sum, payment) => sum + payment.interestCents, 0)
	};
}

/** What the form sends, as typed. */
export interface LoanEntry {
	payment: string;
	/** Which of the two the member knows. The other one is worked out. */
	know: 'end' | 'rate';
	end: string;
	rate: string;
	next: string;
}

export type LoanRefusal = 'payment' | 'end' | 'rate' | 'next' | 'never';

/**
 * The first due date of a loan already being repaid: older than any balance, so every balance finds
 * it running and only a first payment still to come is dated after one. January has all 31 days.
 */
function runningOn(day: string): string {
	return `1900-01-${day.slice(8, 10)}`;
}

/** The next payment the page shows for these terms: a due date after `today`. */
export function nextDueDate(terms: LoanTerms, today: string): string {
	const first = terms.firstDueDate;
	if (first > today) return first;
	const months =
		(Number(today.slice(0, 4)) - Number(first.slice(0, 4))) * 12 +
		Number(today.slice(5, 7)) -
		Number(first.slice(5, 7));
	const at = (step: number) => addCalendarMonths(first, step, Number(first.slice(8, 10)));
	return at(months) > today ? at(months) : at(months + 1);
}

/** « 3,45 » in millionths, exact to the fourth decimal of a percent. Null when it is not a rate. */
function parseRatePpm(value: string): number | null {
	const match = /^(\d{1,3})(?:[.,](\d{1,4}))?$/.exec(value.trim());
	if (!match) return null;
	const ppm = Number(match[1]) * 10_000 + Number((match[2] ?? '').padEnd(4, '0'));
	return ppm <= MAX_LOAN_RATE_PPM ? ppm : null;
}

export interface LoanStart {
	balanceCents: number;
	day: string;
}

/** The newest balance entered and the terms it is lowered by. */
export type LoanStanding = LoanStart & { terms: LoanTerms };

/**
 * The terms behind what was typed, or the first field refused. The page calls it at each key to
 * show the result, and the server again on what it receives, so both always find the same.
 *
 * Terms hold one due day, and every payment since the balance is worked out from it. So a due day
 * that moves cannot be written on the balance entered months ago: it would date again the payments
 * already made, one more or one less. `restarted` says so, with today's balance as the new `from`.
 */
export function readLoanEntry(
	entry: LoanEntry,
	{
		from,
		denomination,
		today,
		standing = null
	}: {
		/** The balance the terms start from, and its day. */
		from: LoanStart;
		denomination: Denomination;
		today: string;
		standing?: LoanStanding | null;
	}
): { terms: LoanTerms | null; from: LoanStart; restarted: boolean } | { refused: LoanRefusal } {
	if (entry.payment.trim() === '') return { terms: null, from, restarted: false };
	const paymentCents = parseNetWorthBalanceCents(entry.payment, denomination);
	if (paymentCents === null || paymentCents <= 0) return { refused: 'payment' };
	const kept = standing?.terms.firstDueDate;

	if (entry.know === 'end') {
		if (!isStorableIsoDate(entry.end) || entry.end <= from.day) return { refused: 'end' };
		// The end gives the due day of a new loan. One already followed has its own.
		const terms = { paymentCents, firstDueDate: kept ?? runningOn(entry.end) };
		const ratePpm = ratePpmFor(from.balanceCents, from.day, terms, entry.end.slice(0, 7));
		return ratePpm === null
			? { refused: 'end' }
			: { terms: { ...terms, ratePpm }, from, restarted: false };
	}

	const ratePpm = parseRatePpm(entry.rate);
	if (ratePpm === null) return { refused: 'rate' };
	if (!isStorableIsoDate(entry.next) || entry.next <= today) return { refused: 'next' };
	const moved = standing !== null && entry.next !== nextDueDate(standing.terms, today);
	const restarted = moved && from.day < today;
	const start = restarted ? { balanceCents: owedOn(standing, today), day: today } : from;
	const terms = { paymentCents, ratePpm, firstDueDate: kept ?? '' };
	if (moved || !kept) {
		terms.firstDueDate = runningOn(entry.next);
		// Further away than the next time this day comes: the first payment is still to be made.
		if (entry.next > nextDueDate(terms, today)) {
			if (isTooFarAhead(entry.next, 'scheduledFirstDate', new Date(today))) {
				return { refused: 'next' };
			}
			terms.firstDueDate = entry.next;
		}
	}
	return loanSchedule(start.balanceCents, start.day, terms)
		? { terms, from: start, restarted }
		: { refused: 'never' };
}
