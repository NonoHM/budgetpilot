import { describe, expect, it } from 'vitest';
import type { LoanTerms } from './loan';
import {
	MAX_LOAN_POINTS,
	estimatedBalance,
	loanOutlook,
	readLoanEntry,
	withLoanPayments,
	type LoanEntry
} from './loanTracking';

const TERMS: LoanTerms = { paymentCents: 110_920, ratePpm: 30_000, firstDueDate: '2026-01-05' };
const EUR = { currency: 'EUR', exponent: 2 };
const NOW = new Date('2026-04-05T08:00:00Z');

const snapshot = (day: string, balanceCents: number, loan: LoanTerms | null = TERMS, id = 'a') => ({
	accountId: id,
	type: 'debt' as const,
	balanceCents,
	...EUR,
	capturedAt: new Date(`${day}T12:00:00Z`),
	loan
});
const drawn = (rows: { capturedAt: Date; balanceCents: number }[]) =>
	rows.map((row) => [row.capturedAt.toISOString(), row.balanceCents]);

describe('withLoanPayments', () => {
	it('adds one point per payment due since the balance, and today’s one no later than now', () => {
		expect(drawn(withLoanPayments([snapshot('2026-02-10', 20_000_000)], new Map(), NOW))).toEqual([
			['2026-02-10T12:00:00.000Z', 20_000_000],
			['2026-03-05T12:00:00.000Z', 19_939_080],
			['2026-04-05T08:00:00.000Z', 19_878_008]
		]);
	});

	it('leaves a debt without terms as it was entered', () => {
		const rows = [snapshot('2025-02-10', 20_000_000, null)];
		expect(withLoanPayments(rows, new Map(), NOW)).toEqual(rows);
	});

	it('stops at the next balance entered, whose own day already holds its payment', () => {
		const rows = [snapshot('2026-01-10', 20_000_000), snapshot('2026-03-05', 15_000_000, null)];
		expect(drawn(withLoanPayments(rows, new Map(), NOW))).toEqual([
			['2026-01-10T12:00:00.000Z', 20_000_000],
			['2026-02-05T12:00:00.000Z', 19_939_080],
			['2026-03-05T12:00:00.000Z', 15_000_000]
		]);
	});

	it('takes the last of two balances of one instant, as the curve does', () => {
		const rows = [snapshot('2026-02-10', 20_000_000), snapshot('2026-02-10', 100_000, null)];
		expect(withLoanPayments(rows, new Map(), NOW)).toEqual(rows);
	});

	it('stops when the account is closed', () => {
		const closed = new Map([['a', new Date('2026-03-01T09:00:00Z')]]);
		const rows = [snapshot('2026-02-10', 20_000_000)];
		expect(withLoanPayments(rows, closed, NOW)).toEqual(rows);
	});

	// Every balance ever entered can carry a loan, and all of them are drawn at once (#191).
	it('draws a bounded number of payments, the latest first, and keeps every balance', () => {
		const terms = { paymentCents: 1, ratePpm: 0, firstDueDate: '1000-01-01' };
		const rows = Array.from({ length: 200 }, (_, i) =>
			snapshot(`${1000 + i * 5}-01-01`, 1_000, terms, `account-${i}`)
		);
		const all = withLoanPayments(rows, new Map(), NOW);
		expect(all).toHaveLength(200 + MAX_LOAN_POINTS);
		expect(all.filter((row) => row.accountId === 'account-199').length).toBeGreaterThan(300);
	});

	it('keeps two loans apart', () => {
		const rows = [snapshot('2026-03-10', 20_000_000), snapshot('2026-03-20', 5_000_000, null, 'b')];
		expect(withLoanPayments(rows, new Map(), NOW).map((row) => row.accountId)).toEqual([
			'a',
			'a',
			'b'
		]);
	});
});

describe('estimatedBalance', () => {
	it('is the last point the curve draws', () => {
		const row = snapshot('2026-02-10', 20_000_000);
		expect(estimatedBalance(row, NOW)).toBe(19_878_008);
		expect(estimatedBalance(row, NOW)).toBe(
			withLoanPayments([row], new Map(), NOW).at(-1)!.balanceCents
		);
	});

	it('is the balance entered without terms', () => {
		expect(estimatedBalance(snapshot('2025-02-10', 20_000_000, null), NOW)).toBe(20_000_000);
	});
});

describe('loanOutlook', () => {
	const from = { balanceCents: 20_000_000, day: '2026-02-10' };

	it('gives what is owed now and what is left to pay after today', () => {
		const outlook = loanOutlook(from, TERMS, '2026-04-05')!;
		expect(outlook.leftCents).toBe(19_878_008);
		expect(outlook.coming[0].date).toBe('2026-05-05');
		expect(outlook.end).toBe('2046-02-05');
		expect(outlook.interestCents).toBe(
			outlook.coming.reduce((sum, row) => sum + row.interestCents, 0)
		);
	});

	it('has nothing to come once it is repaid', () => {
		expect(loanOutlook(from, TERMS, '2050-01-01')).toMatchObject({
			leftCents: 0,
			coming: [],
			interestCents: 0
		});
	});

	it('is null when the payment never repays it', () => {
		expect(loanOutlook(from, { ...TERMS, paymentCents: 100 }, '2026-04-05')).toBeNull();
	});
});

describe('readLoanEntry', () => {
	const from = { balanceCents: 20_000_000, day: '2025-12-31' };
	const entry = (over: Partial<LoanEntry>): LoanEntry => ({
		payment: '1109,20',
		know: 'end',
		end: '2045-12-05',
		rate: '',
		next: '',
		...over
	});
	const read = (over: Partial<LoanEntry>, current: LoanTerms | null = null, today = '2026-01-02') =>
		readLoanEntry(entry(over), { from, denomination: EUR, today, current });

	it('is null when no payment is given: the loan is not tracked', () => {
		expect(read({ payment: ' ' })).toEqual({ terms: null });
	});

	it('finds the rate from the last payment, whose day is the due day', () => {
		const { terms } = read({}) as { terms: LoanTerms };
		expect(terms.firstDueDate).toBe('2025-01-05');
		expect(terms.ratePpm).toBeGreaterThanOrEqual(30_000);
		expect(terms.ratePpm).toBeLessThan(30_100);
	});

	it('keeps the 31st as the due day', () => {
		const { terms } = read({ end: '2045-12-31' }) as { terms: LoanTerms };
		expect(terms.firstDueDate).toBe('2025-01-31');
	});

	it('takes the rate as typed, comma or point', () => {
		for (const rate of ['3,4567', '3.4567']) {
			expect(read({ know: 'rate', rate, next: '2026-01-05' })).toEqual({
				terms: { paymentCents: 110_920, ratePpm: 34_567, firstDueDate: '2025-01-05' }
			});
		}
	});

	it('counts no payment before a first one more than a month away', () => {
		expect(read({ know: 'rate', rate: '3', next: '2026-06-05' })).toMatchObject({
			terms: { firstDueDate: '2026-06-05' }
		});
	});

	it('keeps a deferred start when the next payment is left as shown', () => {
		const current = { ...TERMS, firstDueDate: '2026-06-05' };
		expect(
			read({ know: 'rate', rate: '3', next: '2026-06-05' }, current, '2026-05-20')
		).toMatchObject({ terms: current });
	});

	it('moves a deferred start that is less than a month away without paying the months before', () => {
		const current = { ...TERMS, firstDueDate: '2026-06-05' };
		expect(
			read({ know: 'rate', rate: '3', next: '2026-06-07' }, current, '2026-05-10')
		).toMatchObject({ terms: { firstDueDate: '2026-06-07' } });
	});

	it('counts no payment before a deferred start, once it is behind, when the day or the end moves', () => {
		const current = { ...TERMS, firstDueDate: '2026-03-05' };
		const later = '2026-05-10';
		for (const [over, first] of [
			[{ know: 'rate' as const, rate: '3', next: '2026-06-07' }, '2026-03-07'],
			[{ end: '2045-12-31' }, '2026-03-31'],
			[{ end: '2045-12-07' }, '2026-03-07']
		] as const) {
			expect(read(over, current, later)).toMatchObject({ terms: { firstDueDate: first } });
		}
		const april = { ...TERMS, firstDueDate: '2026-04-05' };
		expect(read({ end: '2045-12-31' }, april, later)).toMatchObject({
			terms: { firstDueDate: '2026-04-30' }
		});
	});

	it.each([
		['payment', { payment: 'abc' }],
		['payment', { payment: '0' }],
		['payment', { payment: '-5' }],
		['end', { end: '' }],
		['end', { end: '2025-11-05' }],
		['end', { payment: '100' }],
		['rate', { know: 'rate' as const, rate: '', next: '2026-01-05' }],
		['rate', { know: 'rate' as const, rate: '101', next: '2026-01-05' }],
		['rate', { know: 'rate' as const, rate: '-1', next: '2026-01-05' }],
		['next', { know: 'rate' as const, rate: '3', next: '' }],
		['next', { know: 'rate' as const, rate: '3', next: '2026-02-31' }],
		['next', { know: 'rate' as const, rate: '3', next: '9999-12-31' }],
		['never', { know: 'rate' as const, rate: '9', next: '2026-01-05' }]
	])('refuses %s: %j', (refused, over) => {
		expect(read(over)).toEqual({ refused });
	});
});
