import { describe, expect, it } from 'vitest';
import {
	MAX_LOAN_PAYMENTS,
	loanBalanceAt,
	loanPaymentsBefore,
	loanSchedule,
	loanYears,
	ratePpmFor,
	type LoanTerms
} from './loan';

// 200 000.00 at 3 % over 240 payments: the constant payment is 1 109.20 by the usual formula,
// M = C * r / (1 - (1 + r)^-n).
const TERMS: LoanTerms = { paymentCents: 110_920, ratePpm: 30_000, firstDueDate: '2026-01-05' };
const schedule = () => loanSchedule(20_000_000, '2025-12-31', TERMS)!;

describe('loanSchedule', () => {
	it('splits the first payment: a month of interest on what is owed, the rest is principal', () => {
		expect(schedule()[0]).toEqual({
			date: '2026-01-05',
			interestCents: 50_000,
			principalCents: 60_920,
			balanceCents: 19_939_080
		});
	});

	it('ends at exactly zero, and the principal repaid adds up to the balance', () => {
		const rows = schedule();
		expect(rows).toHaveLength(240);
		expect(rows.at(-1)!.balanceCents).toBe(0);
		expect(rows.at(-1)!.date).toBe('2045-12-05');
		expect(rows.reduce((sum, row) => sum + row.principalCents, 0)).toBe(20_000_000);
	});

	it('never takes a last payment above the others', () => {
		const last = schedule().at(-1)!;
		expect(last.interestCents + last.principalCents).toBeLessThanOrEqual(TERMS.paymentCents);
	});

	it('refuses a payment that does not cover the interest', () => {
		expect(loanSchedule(20_000_000, '2025-12-31', { ...TERMS, paymentCents: 50_000 })).toBeNull();
		expect(loanSchedule(20_000_000, '2025-12-31', { ...TERMS, paymentCents: 0 })).toBeNull();
	});

	it('refuses a loan longer than the bound, and accepts one of exactly the bound', () => {
		const free = { ...TERMS, ratePpm: 0, paymentCents: 100 };
		expect(loanSchedule(MAX_LOAN_PAYMENTS * 100, '2025-12-31', free)).toHaveLength(
			MAX_LOAN_PAYMENTS
		);
		expect(loanSchedule(MAX_LOAN_PAYMENTS * 100 + 1, '2025-12-31', free)).toBeNull();
	});

	it('repays an interest-free loan with principal alone', () => {
		const rows = loanSchedule(1_000, '2025-12-31', { ...TERMS, ratePpm: 0, paymentCents: 400 })!;
		expect(rows.map((row) => row.principalCents)).toEqual([400, 400, 200]);
		expect(rows.every((row) => row.interestCents === 0)).toBe(true);
	});

	it('has nothing left to pay on a loan at zero', () => {
		expect(loanSchedule(0, '2025-12-31', TERMS)).toEqual([]);
	});

	it('keeps the day of a loan due on the 31st after a shorter month', () => {
		const rows = loanSchedule(20_000_000, '2025-12-31', { ...TERMS, firstDueDate: '2026-01-31' })!;
		expect(rows.slice(0, 3).map((row) => row.date)).toEqual([
			'2026-01-31',
			'2026-02-28',
			'2026-03-31'
		]);
	});

	it('counts only the payments after the day of the balance', () => {
		// A balance read on the day of a payment already holds it.
		expect(loanSchedule(20_000_000, '2026-03-05', TERMS)![0].date).toBe('2026-04-05');
		expect(loanSchedule(20_000_000, '2026-03-04', TERMS)![0].date).toBe('2026-03-05');
	});
});

describe('loanBalanceAt', () => {
	it('is the balance entered until a payment is due, then falls by its principal', () => {
		const rows = schedule();
		expect(loanBalanceAt(20_000_000, rows, '2026-01-04')).toBe(20_000_000);
		expect(loanBalanceAt(20_000_000, rows, '2026-01-05')).toBe(19_939_080);
		expect(loanBalanceAt(20_000_000, rows, '2060-01-01')).toBe(0);
	});
});

describe('ratePpmFor', () => {
	it('finds the rate whose last payment falls in the month given', () => {
		const found = ratePpmFor(20_000_000, '2025-12-31', TERMS, '2045-12')!;
		expect(Math.abs(found - 30_000)).toBeLessThan(10);
		const rows = loanSchedule(20_000_000, '2025-12-31', { ...TERMS, ratePpm: found })!;
		expect(rows.at(-1)!.date.slice(0, 7)).toBe('2045-12');
	});

	it('finds next to nothing when the payments are the principal', () => {
		const free = { paymentCents: 100_000, firstDueDate: '2026-01-05' };
		expect(ratePpmFor(1_200_000, '2025-12-31', free, '2026-12')).toBeLessThan(10);
	});

	it('refuses an end the payments cannot reach, or one already past', () => {
		expect(ratePpmFor(20_000_000, '2025-12-31', TERMS, '2030-01')).toBeNull();
		expect(ratePpmFor(20_000_000, '2025-12-31', TERMS, '2025-11')).toBeNull();
	});
});

describe('loanYears', () => {
	it('adds the payments of each year and keeps the balance it ends on', () => {
		const rows = schedule();
		const years = loanYears(rows);
		expect(years).toHaveLength(20);
		const first = rows.slice(0, 12);
		expect(years[0]).toEqual({
			year: '2026',
			interestCents: first.reduce((sum, row) => sum + row.interestCents, 0),
			principalCents: first.reduce((sum, row) => sum + row.principalCents, 0),
			balanceCents: first.at(-1)!.balanceCents,
			payments: first
		});
	});
});

// `toISOString` writes a year past 9999 as « +010000 », which sorts before every other date.
describe('a loan that would run past the year 9999', () => {
	it('is never repaid, rather than dated wrong', () => {
		const terms = { paymentCents: 10, ratePpm: 0, firstDueDate: '9999-11-30' };
		expect(loanSchedule(100, '9999-01-01', terms)).toBeNull();
		expect(
			loanPaymentsBefore(100, '9999-01-01', terms, '9999-12-31').map(({ date }) => date)
		).toEqual(['9999-11-30', '9999-12-30']);
	});
});
