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
 * The payments one member's curve draws at most: 160 mortgages of 25 years. Every balance ever
 * entered can carry a loan, so without it a stored history could hold the whole server.
 */
export const MAX_LOAN_POINTS = 50_000;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

function dayAfter(date: Date): string {
	return isoDay(new Date(date.getTime() + 86_400_000));
}

/** What is owed now: the balance entered, less the payments due since. */
export function estimatedBalance(
	{ balanceCents, capturedAt, loan }: TrackedBalance,
	now: Date
): number {
	if (!loan) return balanceCents;
	const paid = loanPaymentsBefore(balanceCents, isoDay(capturedAt), loan, dayAfter(now));
	return paid.at(-1)?.balanceCents ?? balanceCents;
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
			const until = next ? isoDay(next) : dayAfter(now);
			for (const payment of loanPaymentsBefore(balanceCents, isoDay(capturedAt), loan, until)) {
				// Midday, as a balance entered for a past day. Today's cannot be later than now.
				const noon = new Date(`${payment.date}T12:00:00Z`);
				const at = noon > now ? now : noon;
				if ((closed && at >= closed) || points >= MAX_LOAN_POINTS) break;
				points += 1;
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
 * The day of the month of `day`, from the year of the balance on: January has all 31. A loan known
 * to start after its balance keeps the month of its first payment, or months never paid would count.
 */
function dueFrom(balanceDay: string, day: string, current: LoanTerms | null): string {
	const dueDay = Number(day.slice(8, 10));
	return current && current.firstDueDate > balanceDay
		? addCalendarMonths(current.firstDueDate, 0, dueDay)
		: addCalendarMonths(`${balanceDay.slice(0, 4)}-01-01`, 0, dueDay);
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

/**
 * The terms behind what was typed, or the first field refused. The page calls it at each key to
 * show the result, and the server again on what it receives, so both always find the same.
 */
export function readLoanEntry(
	entry: LoanEntry,
	{
		from,
		denomination,
		today,
		current
	}: {
		/** The balance the terms start from, and its day. */
		from: { balanceCents: number; day: string };
		denomination: Denomination;
		today: string;
		current: LoanTerms | null;
	}
): { terms: LoanTerms | null } | { refused: LoanRefusal } {
	if (entry.payment.trim() === '') return { terms: null };
	const paymentCents = parseNetWorthBalanceCents(entry.payment, denomination);
	if (paymentCents === null || paymentCents <= 0) return { refused: 'payment' };

	if (entry.know === 'end') {
		if (!isStorableIsoDate(entry.end) || entry.end <= from.day) return { refused: 'end' };
		const terms = { paymentCents, firstDueDate: dueFrom(from.day, entry.end, current) };
		const ratePpm = ratePpmFor(from.balanceCents, from.day, terms, entry.end.slice(0, 7));
		return ratePpm === null ? { refused: 'end' } : { terms: { ...terms, ratePpm } };
	}

	const ratePpm = parseRatePpm(entry.rate);
	if (ratePpm === null) return { refused: 'rate' };
	if (!isStorableIsoDate(entry.next)) return { refused: 'next' };
	let firstDueDate = dueFrom(from.day, entry.next, current);
	if (current && entry.next === nextDueDate(current, today)) firstDueDate = current.firstDueDate;
	// Not started to be repaid: its first payment is still ahead, or further than a month away.
	else if (
		(current && current.firstDueDate > today) ||
		entry.next > addCalendarMonths(today, 1, Number(today.slice(8, 10)))
	) {
		if (isTooFarAhead(entry.next, 'scheduledFirstDate', new Date(today)))
			return { refused: 'next' };
		firstDueDate = entry.next;
	}
	const terms = { paymentCents, ratePpm, firstDueDate };
	return loanSchedule(from.balanceCents, from.day, terms) ? { terms } : { refused: 'never' };
}
