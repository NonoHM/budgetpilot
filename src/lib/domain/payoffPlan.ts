import {
	MAX_LOAN_PAYMENTS,
	loanSchedule,
	parseRatePpm,
	type LoanPayment,
	type LoanTerms
} from './loan';
import { maxMinorUnits, type Denomination } from './money';
import {
	MAX_NET_WORTH_BALANCE_MAJOR,
	parseNetWorthBalanceCents,
	type NetWorthAccountType
} from './netWorth';
import { isStorableIsoDate } from './transaction';

/**
 * A debt with no term, a card or an overdraft (#191): so much a month until nothing is owed. No
 * bank takes this payment on a day, so unlike a loan it never moves the balance by itself. The plan
 * is a promise, and each new balance says whether it is kept.
 */
export interface PayoffPlan {
	/** What the member pays each month, interest included. */
	paymentCents: number;
	/** The yearly nominal rate in millionths, as on a loan. */
	ratePpm: number;
}

/** How a debt is repaid. Only a loan has a due day, and only a loan lowers a balance by itself. */
export type Repayment = LoanTerms | PayoffPlan;

export function isLoan(repayment: Repayment): repayment is LoanTerms {
	return 'firstDueDate' in repayment;
}

/** The accounts a plan can be about: a debt, or a checking account that goes below zero. */
export function canHoldPlan(type: NetWorthAccountType): boolean {
	return type === 'debt' || type === 'checking';
}

/**
 * What a balance owes. On a debt the sign says nothing: one typed by hand is most often positive, and
 * a bank can state the same card with a minus (see `suggestNetWorthAccountType`), also once unlinked.
 */
export function owedCents(type: NetWorthAccountType, balanceCents: number): number {
	return type === 'debt' ? Math.abs(balanceCents) : -balanceCents;
}

/** What is owed on a day, as a positive amount. */
export interface Owed {
	owedCents: number;
	day: string;
}

const monthOf = (day: string) => day.slice(0, 7);
const monthIndex = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

/** January has 31 days, so this due day is the last one of every month. */
const EACH_MONTH_END = '1900-01-31';

/** Past the last day of its month in any calendar: that month's payment is behind. */
const wholeMonth = (day: string) => `${monthOf(day)}-31`;

/** One payment a month from the month after the balance, counted once that month is over. */
export function planSchedule({ owedCents, day }: Owed, plan: PayoffPlan): LoanPayment[] | null {
	return loanSchedule(owedCents, wholeMonth(day), { ...plan, firstDueDate: EACH_MONTH_END });
}

/** The smallest payment that ends by `endMonth` (yyyy-mm). Null when none does. */
export function paymentCentsFor(from: Owed, ratePpm: number, endMonth: string): number | null {
	const months = monthIndex(endMonth) - monthIndex(from.day);
	// Past what an integer holds exactly, the search below would stop moving: a restored file can.
	if (from.owedCents <= 0 || !Number.isSafeInteger(4 * from.owedCents)) return null;
	if (months < 1 || months > MAX_LOAN_PAYMENTS) return null;
	const endsBy = (paymentCents: number) => {
		const last = planSchedule(from, { paymentCents, ratePpm })?.at(-1);
		return last !== undefined && monthOf(last.date) <= endMonth;
	};
	// Twice what is owed repays it in one month at any rate, and a higher payment never ends later.
	let short = 0;
	let enough = 2 * from.owedCents;
	while (enough - short > 1) {
		const middle = Math.floor((short + enough) / 2);
		if (endsBy(middle)) enough = middle;
		else short = middle;
	}
	return enough;
}

export interface PlanStanding {
	status: 'repaid' | 'onTrack' | 'ahead' | 'late';
	/** A whole month went by since the last balance, so nobody can say whether it was paid. */
	stale: boolean;
	/** The last month at this payment, from the latest balance. Null when it never ends. */
	end: string | null;
	plannedEnd: string | null;
	/** Months between the two: above zero when late. */
	monthsOff: number;
	coming: LoanPayment[];
	interestCents: number;
	/** What the plan expected on the day of the latest balance, this month's payment still to come. */
	expectedCents: number;
}

/** Below half a payment, a gap is the bank's rounding or its calendar, not a payment missed. */
const HALF = 0.5;

/** How many payments are left, the last one counted for what it is worth. */
function paymentsLeft(rows: readonly LoanPayment[], { paymentCents }: PayoffPlan): number {
	const last = rows.at(-1);
	return last ? rows.length - 1 + (last.principalCents + last.interestCents) / paymentCents : 0;
}

const lastMonth = (rows: readonly LoanPayment[]) =>
	rows.length > 0 ? monthOf(rows[rows.length - 1].date) : null;

/**
 * Where a plan stands. A gap is measured in payments, so owing less never reads as later, and it is
 * said only once it moves the end by a month: a few cents are not worth a warning.
 */
export function planStanding({ start, latest, plan }: TrackedPlan, today: string): PlanStanding {
	const planned = planSchedule(start, plan) ?? [];
	const plannedEnd = lastMonth(planned);
	// A payment is behind once its month is over, as `planSchedule` counts it.
	const due = planned.filter((payment) => payment.date >= latest.day);
	const expectedCents =
		planned.findLast((payment) => payment.date < latest.day)?.balanceCents ?? start.owedCents;
	const base = { plannedEnd, expectedCents };
	if (latest.owedCents <= 0) {
		const nothing = { end: null, monthsOff: 0, coming: [], interestCents: 0 };
		return { ...base, ...nothing, status: 'repaid', stale: false };
	}

	const stale = wholeMonth(shiftMonth(latest.day, 1)) < today;
	const month = monthOf(due[0]?.date ?? latest.day);
	const from = (first: string) =>
		planSchedule({ owedCents: latest.owedCents, day: `${shiftMonth(first, -1)}-01` }, plan);
	let coming = from(month);
	if (!coming) {
		const unknown = { end: null, monthsOff: 0, coming: [], interestCents: 0 };
		return { ...base, ...unknown, status: 'late', stale };
	}

	let gap = paymentsLeft(coming, plan) - paymentsLeft(due, plan);
	// This month's payment is already made when most of it is gone, unless that would end later.
	if (month === monthOf(latest.day) && gap <= -HALF) {
		const next = from(shiftMonth(month, 1));
		if (next && (!plannedEnd || lastMonth(next)! <= plannedEnd)) {
			coming = next;
			gap += 1;
		}
	}
	const extra = coming.at(-2);
	if (due.length > 0 && gap < HALF && lastMonth(coming)! > plannedEnd! && extra) {
		// The few cents past the end planned go with its last payment.
		const last = coming.at(-1)!;
		const interestCents = extra.interestCents + last.interestCents;
		const principalCents = extra.principalCents + last.principalCents;
		coming = [...coming.slice(0, -2), { ...extra, interestCents, principalCents, balanceCents: 0 }];
	}
	const end = lastMonth(coming)!;
	const monthsOff = plannedEnd ? monthIndex(end) - monthIndex(plannedEnd) : 0;
	return {
		...base,
		status: monthsOff > 0 ? 'late' : monthsOff < 0 && gap <= -HALF ? 'ahead' : 'onTrack',
		stale,
		end,
		monthsOff,
		coming,
		interestCents: coming.reduce((sum, payment) => sum + payment.interestCents, 0)
	};
}

/**
 * For a plan that is late: the payment that still ends in the month planned, when one does. Worked
 * out as the form does it, from what is owed today, so a plan changed today starts next month.
 */
export function catchUpCents(
	{ plan }: TrackedPlan,
	{ status, plannedEnd }: PlanStanding,
	owedToday: Owed
): number | null {
	if (status !== 'late' || !plannedEnd) return null;
	return paymentCentsFor(owedToday, plan.ratePpm, plannedEnd);
}

function shiftMonth(day: string, by: number): string {
	const index = monthIndex(day) + by;
	return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

const LOW_POINT_DAYS = 31;

/** The first day whose balances still count on `day`. */
export function lowPointOpens(day: string): string {
	return new Date(Date.parse(day) - LOW_POINT_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/**
 * What an overdraft amounts to: the lowest the account went in the month before `day`. Pay comes in
 * and goes out, so the balance of one day says when it was read, not what is left to repay.
 * `points` go from the oldest to the newest, and there is at least one. A bank says every change, so
 * the balance standing as the month opens counts too; one typed long ago says nothing of that month.
 */
export function lowPoint(
	points: readonly Owed[],
	day: string,
	synced: boolean,
	newest = points.length - 1
): Owed {
	const opens = lowPointOpens(day);
	let { owedCents } = points[newest];
	for (let index = newest; index >= 0; index -= 1) {
		const point = points[index];
		// What is typed again for a day replaces what was typed before.
		const said = synced || (point.day >= opens && points[index + 1]?.day !== point.day);
		if (index === newest || said) owedCents = Math.max(owedCents, point.owedCents);
		if (point.day <= opens) break;
	}
	return { owedCents, day };
}

/** Every balance of one account with the repayment it carries, from the oldest to the newest. */
export interface PlanPoint extends Owed {
	repayment: Repayment | null;
}

export interface TrackedPlan {
	plan: PayoffPlan;
	start: Owed;
	latest: Owed;
}

/**
 * The plan an account follows, from the first balance that carried it without a break. What was said
 * last for that day stands for it, so a typing mistake put right is no money repaid. A debt repaid
 * and then owed again starts from there.
 */
export function trackedPlan(
	points: readonly PlanPoint[],
	type: NetWorthAccountType,
	/** The bank states the balance, and the day it last did: it adds no point when nothing moved. */
	bank: { synced: boolean; seenOn: string | null }
): TrackedPlan | null {
	const plan = points.at(-1)?.repayment;
	if (!plan || isLoan(plan)) return null;
	const owedAt = (index: number, day = points[index].day): Owed =>
		type === 'checking'
			? lowPoint(points, day, bank.synced, index)
			: { owedCents: points[index].owedCents, day };
	const newest = points.length - 1;
	const seen = bank.seenOn && bank.seenOn > points[newest].day ? bank.seenOn : undefined;
	const latest = owedAt(newest, seen);

	let first = newest;
	while (first > 0 && sameRepayment(points[first - 1].repayment, plan)) {
		if (latest.owedCents > 0 && owedAt(first - 1).owedCents <= 0) break;
		first -= 1;
	}
	const { day } = points[first];
	while (first < newest && points[first + 1].day === day) first += 1;
	return { plan, start: owedAt(first), latest };
}

export function sameRepayment(a: Repayment | null, b: Repayment | null): boolean {
	if (!a || !b) return a === b;
	return (
		a.paymentCents === b.paymentCents &&
		a.ratePpm === b.ratePpm &&
		(isLoan(a) ? a.firstDueDate : null) === (isLoan(b) ? b.firstDueDate : null)
	);
}

/** What the form sends, as typed. */
export interface PlanEntry {
	/** Which of the two the member sets. The other one is worked out. */
	fix: 'amount' | 'end';
	payment: string;
	end: string;
	rate: string;
}

export type PlanRefusal = 'payment' | 'end' | 'rate' | 'never';

/**
 * The plan behind what was typed, or the first field refused. Null when the amount is left empty, and
 * the end with it: nothing is followed. Called at each key by the form, and again by the server.
 */
export function readPlanEntry(
	entry: PlanEntry,
	{
		from,
		denomination,
		today = from.day,
		kept = null
	}: {
		from: Owed;
		denomination: Denomination;
		/** When `from` is for a past day: an end already behind is no end to plan. */
		today?: string;
		/** The plan stored: sent back as it is, it stays, even once it no longer repays the debt. */
		kept?: PayoffPlan | null;
	}
): { plan: PayoffPlan | null } | { refused: PlanRefusal } {
	const bare = entry.payment.trim() === '' && (entry.fix === 'amount' || entry.end === '');
	if (bare) return { plan: null };
	const ratePpm = parseRatePpm(entry.rate);
	if (entry.fix === 'end') {
		const sooner = today > from.day ? today : from.day;
		if (!isStorableIsoDate(entry.end) || monthOf(entry.end) <= monthOf(sooner)) {
			return { refused: 'end' };
		}
		if (ratePpm === null) return { refused: 'rate' };
		const paymentCents = paymentCentsFor(from, ratePpm, monthOf(entry.end));
		const most = maxMinorUnits(MAX_NET_WORTH_BALANCE_MAJOR, denomination);
		if (paymentCents === null || paymentCents > most) return { refused: 'end' };
		return { plan: { paymentCents, ratePpm } };
	}
	const paymentCents = parseNetWorthBalanceCents(entry.payment, denomination);
	if (paymentCents === null || paymentCents <= 0) return { refused: 'payment' };
	if (ratePpm === null) return { refused: 'rate' };
	const plan = { paymentCents, ratePpm };
	if (sameRepayment(plan, kept)) return { plan };
	// With nothing owed the schedule is empty: the plan waits for the next balance.
	return planSchedule(from, plan) ? { plan } : { refused: 'never' };
}

const NO_TERM =
	/\b(carte|cards?|visa|mastercard|amex|decouvert|overdraft|revolving|renouvelable|line of credit)\b/;

/** How a debt of this name is most likely repaid, for the form to open on. The member can switch. */
export function repaymentKindFor(name: string): 'loan' | 'plan' {
	const plain = name.slice(0, 200).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	return NO_TERM.test(plain) ? 'plan' : 'loan';
}
