import { describe, expect, it } from 'vitest';
import { MAX_LOAN_PAYMENTS, loanPaymentsBefore, type LoanTerms } from './loan';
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
		expect(all.length).toBeGreaterThan(MAX_LOAN_POINTS);
		expect(all.length).toBeLessThanOrEqual(200 + MAX_LOAN_POINTS + MAX_LOAN_PAYMENTS);
		expect(all.filter((row) => row.accountId === 'account-199').length).toBeGreaterThan(300);
	});

	it('works nothing out for a closed account beyond its last day', () => {
		const closed = new Map([['a', new Date('1000-01-01T00:00:00Z')]]);
		const terms = { paymentCents: 1, ratePpm: 0, firstDueDate: '1000-01-01' };
		const rows = Array.from({ length: 2_000 }, () => snapshot('1500-01-01', 1_000, terms));
		const start = performance.now();
		expect(withLoanPayments(rows, closed, NOW)).toHaveLength(2_000);
		expect(performance.now() - start).toBeLessThan(500);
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
		readLoanEntry(entry(over), {
			from,
			denomination: EUR,
			today,
			standing: current && { ...from, terms: current }
		});

	it('is null when no payment is given: the loan is not tracked', () => {
		expect(read({ payment: ' ' })).toMatchObject({ terms: null });
	});

	it('finds the rate from the last payment, whose day is the due day', () => {
		const { terms } = read({}) as { terms: LoanTerms };
		expect(terms.firstDueDate).toBe('1900-01-05');
		expect(terms.ratePpm).toBeGreaterThanOrEqual(30_000);
		expect(terms.ratePpm).toBeLessThan(30_100);
	});

	it('keeps the 31st as the due day', () => {
		const { terms } = read({ end: '2045-12-31' }) as { terms: LoanTerms };
		expect(terms.firstDueDate).toBe('1900-01-31');
	});

	it('takes the rate as typed, comma or point', () => {
		for (const rate of ['3,4567', '3.4567']) {
			expect(read({ know: 'rate', rate, next: '2026-01-05' })).toMatchObject({
				terms: { paymentCents: 110_920, ratePpm: 34_567, firstDueDate: '1900-01-05' }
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

	// The payments a member made are neither dated again nor counted twice, wherever the day moves.
	it.each([
		// A running loan, before and after this month's payment, to a day before or after the balance's.
		['2026-01-10', '2026-01-05', '2026-07-10', '2026-08-12'],
		['2026-01-10', '2026-01-05', '2026-07-03', '2026-07-12'],
		['2026-03-10', '1900-01-25', '2026-07-03', '2026-08-05'],
		// A deferred one, before and after its first payment.
		['2025-12-31', '2026-06-05', '2026-05-10', '2026-06-07'],
		['2025-12-31', '2026-03-05', '2026-05-10', '2026-06-07'],
		// A payment holiday.
		['2026-01-10', '2026-01-05', '2026-07-10', '2026-10-05']
	])(
		'from a balance of %s first due on %s, on %s moves the next payment to %s and no other',
		(day, firstDueDate, today, next) => {
			const standing = { balanceCents: 20_000_000, day, terms: { ...TERMS, firstDueDate } };
			const now = new Date(`${today}T12:00:00Z`);
			const owed = estimatedBalance(
				{ balanceCents: 20_000_000, capturedAt: new Date(day), loan: standing.terms },
				now
			);
			const result = readLoanEntry(entry({ know: 'rate', rate: '3', next }), {
				from: standing,
				denomination: EUR,
				today,
				standing
			});
			expect(result).toMatchObject({ restarted: true, from: { balanceCents: owed, day: today } });
			if (!('from' in result)) throw new Error('refused');
			expect(loanOutlook(result.from, result.terms!, today)?.coming[0].date).toBe(next);
		}
	);

	it('keeps the due day and the start of a loan already followed when only its end is given', () => {
		const current = { ...TERMS, firstDueDate: '2026-03-05' };
		expect(read({ end: '2045-12-31' }, current, '2026-05-10')).toMatchObject({
			terms: { firstDueDate: '2026-03-05' },
			restarted: false
		});
	});

	it('finds a loan already running at a balance filled in for years before', () => {
		const { terms } = read({ know: 'rate', rate: '3', next: '2026-01-05' }) as {
			terms: LoanTerms;
		};
		expect(loanPaymentsBefore(20_000_000, '2020-06-10', terms, '2020-08-01')).toHaveLength(1);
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
		['next', { know: 'rate' as const, rate: '3', next: '2026-01-02' }],
		['next', { know: 'rate' as const, rate: '3', next: '9999-12-31' }],
		['never', { know: 'rate' as const, rate: '9', next: '2026-01-05' }]
	])('refuses %s: %j', (refused, over) => {
		expect(read(over)).toEqual({ refused });
	});
});
