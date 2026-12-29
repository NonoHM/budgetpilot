import { addCalendarMonths } from './forecast';

/**
 * A loan repaid by constant monthly payments (#191): the usual household loan in France and the
 * fully amortizing loan elsewhere. Everything here is derived from the balance last entered and the
 * terms; nothing is stored, so a schedule cannot disagree with its balance.
 */
export interface LoanTerms {
	/** What repays the loan each month: principal and interest, without insurance. */
	paymentCents: number;
	/** The yearly nominal rate in millionths: 3.45 % is 34 500. A twelfth of it runs each month. */
	ratePpm: number;
	/** A due date, ISO. It gives the day of the month, and no payment is counted before it. */
	firstDueDate: string;
}

export interface LoanPayment {
	date: string;
	interestCents: number;
	principalCents: number;
	/** What is still owed once it is paid. */
	balanceCents: number;
}

export interface LoanYear {
	year: string;
	interestCents: number;
	principalCents: number;
	balanceCents: number;
	payments: LoanPayment[];
}

/** Fifty years: longer than any household loan, and the bound on what one page computes. */
export const MAX_LOAN_PAYMENTS = 600;
/** 100 % a year. */
export const MAX_LOAN_RATE_PPM = 1_000_000;

/** « 3,45 » in millionths, exact to the fourth decimal of a percent. Null when it is not a rate. */
export function parseRatePpm(value: string): number | null {
	const match = /^(\d{1,3})(?:[.,](\d{1,4}))?$/.exec(value.trim());
	if (!match) return null;
	const ppm = Number(match[1]) * 10_000 + Number((match[2] ?? '').padEnd(4, '0'));
	return ppm <= MAX_LOAN_RATE_PPM ? ppm : null;
}

const MONTHLY_PPM = 12_000_000n;

/** A month of interest, to the nearest minor unit. BigInt: a balance times a rate passes 2^53. */
function monthInterest(balanceCents: number, ratePpm: number): number {
	const doubled = 2n * BigInt(balanceCents) * BigInt(ratePpm) + MONTHLY_PPM;
	return Number(doubled / (2n * MONTHLY_PPM));
}

function dueDate(firstDueDate: string, step: number): string {
	return addCalendarMonths(firstDueDate, step, Number(firstDueDate.slice(8, 10)));
}

/** The first payment after the day of the balance, which already holds that day's payment. */
function firstStepAfter(firstDueDate: string, balanceDate: string): number {
	if (firstDueDate > balanceDate) return 0;
	const months =
		(Number(balanceDate.slice(0, 4)) - Number(firstDueDate.slice(0, 4))) * 12 +
		Number(balanceDate.slice(5, 7)) -
		Number(firstDueDate.slice(5, 7));
	return dueDate(firstDueDate, months) > balanceDate ? months : months + 1;
}

/** One payment after the other, until nothing is owed or the payment no longer covers the interest. */
function* paymentsAfter(
	balanceCents: number,
	balanceDate: string,
	terms: LoanTerms
): Generator<LoanPayment> {
	const start = firstStepAfter(terms.firstDueDate, balanceDate);
	let left = balanceCents;
	for (let step = start; left > 0 && step < start + MAX_LOAN_PAYMENTS; step += 1) {
		const interestCents = monthInterest(left, terms.ratePpm);
		const principalCents = Math.min(left, terms.paymentCents - interestCents);
		const date = dueDate(terms.firstDueDate, step);
		// Past the year 9999 a date is written « +010000 » and no longer sorts.
		if (principalCents <= 0 || date.startsWith('+')) return;
		left -= principalCents;
		yield {
			date,
			interestCents,
			principalCents,
			balanceCents: left
		};
	}
}

/**
 * Every payment left after `balanceDate`, the last one cut to what remains. Null when these terms
 * never repay the loan, or not within `MAX_LOAN_PAYMENTS`.
 */
export function loanSchedule(
	balanceCents: number,
	balanceDate: string,
	terms: LoanTerms
): LoanPayment[] | null {
	const payments = [...paymentsAfter(balanceCents, balanceDate, terms)];
	return balanceCents <= 0 || payments.at(-1)?.balanceCents === 0 ? payments : null;
}

/**
 * The payments due after the day of the balance and before `day`, without working out the rest:
 * a curve asks it of every balance ever entered. Terms that never repay the loan give the ones
 * that do lower it, and the balance then stays where it is.
 */
export function loanPaymentsBefore(
	balanceCents: number,
	balanceDate: string,
	terms: LoanTerms,
	day: string
): LoanPayment[] {
	const due: LoanPayment[] = [];
	for (const payment of paymentsAfter(balanceCents, balanceDate, terms)) {
		if (payment.date >= day) break;
		due.push(payment);
	}
	return due;
}

/** What is owed at the end of `day`: the balance entered, less the payments due since. */
export function loanBalanceAt(
	balanceCents: number,
	schedule: readonly LoanPayment[],
	day: string
): number {
	return schedule.findLast((payment) => payment.date <= day)?.balanceCents ?? balanceCents;
}

/**
 * The rate that ends the loan in `endMonth` (yyyy-mm), for a member who knows the date and not the
 * rate: the highest one that does, so its last payment is a whole one. Null when no rate does.
 */
export function ratePpmFor(
	balanceCents: number,
	balanceDate: string,
	terms: Omit<LoanTerms, 'ratePpm'>,
	endMonth: string
): number | null {
	const endsBy = (ratePpm: number) => {
		const last = loanSchedule(balanceCents, balanceDate, { ...terms, ratePpm })?.at(-1);
		return last !== undefined && last.date.slice(0, 7) <= endMonth;
	};
	if (!endsBy(0)) return null;
	// A higher rate never ends sooner, so the last rate that fits is found by halving.
	let fits = 0;
	let tooHigh = MAX_LOAN_RATE_PPM + 1;
	while (tooHigh - fits > 1) {
		const middle = Math.floor((fits + tooHigh) / 2);
		if (endsBy(middle)) fits = middle;
		else tooHigh = middle;
	}
	return fits;
}

export function loanYears(schedule: readonly LoanPayment[]): LoanYear[] {
	const years: LoanYear[] = [];
	for (const payment of schedule) {
		const year = payment.date.slice(0, 4);
		let current = years.at(-1);
		if (current?.year !== year) {
			current = { year, interestCents: 0, principalCents: 0, balanceCents: 0, payments: [] };
			years.push(current);
		}
		current.interestCents += payment.interestCents;
		current.principalCents += payment.principalCents;
		current.balanceCents = payment.balanceCents;
		current.payments.push(payment);
	}
	return years;
}
