import { describe, expect, it, vi } from 'vitest';
import type { ForecastInputTransaction } from './forecast';
import type { DeclaredSchedule } from './scheduledTransactions';
import type { StreamActionInput } from './upcomingBills';
import { withDeclaredFlows } from './scheduledTransactions';
import { findYearlyPayments, monthlySetAsideCents, yearlyScheduleLabel } from './yearlyPayments';

const TODAY = '2026-12-30';
let nextId = 0;
const tx = (
	date: string,
	amountCents: number,
	label = 'PRLV SEPA ASSURAUTO',
	over: Partial<ForecastInputTransaction> = {}
): ForecastInputTransaction => ({
	id: `tx-${++nextId}`,
	date,
	label,
	amountCents,
	category: 'Transport',
	type: amountCents >= 0 ? 'income' : 'expense',
	...over
});
/** Old enough that the member has a history, and no payment a year apart. */
const old = () => tx('2024-06-01', -500, 'KIOSK');
const insurance = () => [tx('2025-04-12', -46_000), tx('2026-04-12', -48_000)];

const find = (
	transactions: ForecastInputTransaction[],
	schedules: DeclaredSchedule[] = [],
	actions: StreamActionInput[] = [],
	todayIso = TODAY
) =>
	findYearlyPayments({
		transactions,
		schedules,
		actions,
		todayIso,
		maxAmountCents: 100_000_000,
		displayName
	});
/** As the server's: the bank's own words go. */
const displayName = (label: string) => label.replace(/PRLV|SEPA|\d+/g, '').trim();

const schedule = (over: Partial<DeclaredSchedule> = {}): DeclaredSchedule => ({
	id: 'sched-1',
	label: 'Assurauto',
	direction: 'expense',
	amountCents: 48_000,
	cadence: 'yearly',
	firstDate: '2026-04-12',
	createdDate: TODAY,
	...over
});

describe('findYearlyPayments', () => {
	it('proposes a payment seen twice once, at its latest amount, a year after the latest date', () => {
		const rows = insurance();
		expect(find([old(), ...rows])).toEqual([
			{
				key: 'prlv sepa assurauto',
				label: 'ASSURAUTO',
				bankLabel: 'PRLV SEPA ASSURAUTO',
				amountCents: 48_000,
				lastDate: '2026-04-12',
				nextDate: '2027-04-12',
				occurrenceIds: rows.map((row) => row.id)
			}
		]);
	});

	it('reads an imported expense, stored without its sign', () => {
		const rows = insurance().map((row) => ({ ...row, amountCents: -row.amountCents }));
		expect(find([old(), ...rows]).map((p) => p.amountCents)).toEqual([48_000]);
	});

	it('orders by next date, whatever the order of the rows', () => {
		const rows = [
			tx('2026-10-15', -90_000, 'IMPOTS'),
			tx('2025-10-15', -88_000, 'IMPOTS'),
			...insurance().reverse(),
			old()
		];
		expect(find(rows).map((p) => p.nextDate)).toEqual(['2027-04-12', '2027-10-15']);
	});

	it('groups a label whose category or digits changed between the two years', () => {
		const rows = [
			tx('2025-04-12', -46_000, 'PRLV ASSURAUTO 2025', { category: 'Transport' }),
			tx('2026-04-12', -46_000, 'PRLV ASSURAUTO 2026', { category: 'Assurance' })
		];
		expect(find([old(), ...rows])).toHaveLength(1);
	});

	it.each([
		['5 days late', '2026-04-17', 1],
		['6 days late', '2026-04-18', 0],
		['5 days early', '2026-04-07', 1],
		['8 days early', '2026-04-04', 0]
	])('keeps a payment within 5 days of its anniversary: %s', (_, second, count) => {
		expect(find([old(), tx('2025-04-12', -46_000), tx(second, -46_000)])).toHaveLength(count);
	});

	it('counts from the anniversary, not 365 days, across a leap day', () => {
		// 5 days late over 29 February is 371 days.
		const rows = [tx('2023-06-10', -4_000), tx('2024-06-15', -4_000)];
		expect(find([tx('2022-01-01', -1, 'KIOSK'), ...rows], [], [], '2024-07-01')).toHaveLength(1);
	});

	it.each([
		['15 % more', -11_500, 1],
		['just over 15 %', -11_501, 0],
		['15 % less', -8_696, 1],
		['half', -5_000, 0]
	])('keeps an amount within 15 %% of the year before: %s', (_, second, count) => {
		expect(find([old(), tx('2025-04-12', -10_000), tx('2026-04-12', second)])).toHaveLength(count);
	});

	it('proposes nothing for a shop also paid at another date', () => {
		expect(find([old(), ...insurance(), tx('2025-09-03', -46_000)])).toEqual([]);
	});

	it('proposes nothing for a monthly payment', () => {
		const rows = Array.from({ length: 24 }, (_, i) =>
			tx(new Date(Date.UTC(2025, i, 5)).toISOString().slice(0, 10), -1_399, 'NETFLIX')
		);
		expect(find([old(), ...rows])).toEqual([]);
	});

	it('proposes nothing whose name is part of another payment', () => {
		// Declared, « orange » would take the payments of « orange mobile » as its own.
		const rows = [
			tx('2025-04-12', -6_000, 'ORANGE'),
			tx('2026-04-12', -6_000, 'ORANGE'),
			tx('2026-11-05', -1_999, 'ORANGE MOBILE')
		];
		expect(find([old(), ...rows])).toEqual([]);
		// The name shown is the one declared, so it is the one compared.
		const shown = [...insurance(), tx('2026-11-05', -1_999, 'CB ASSURAUTO PARIS')];
		expect(find([old(), ...shown])).toEqual([]);
	});

	it('proposes nothing past the expected date: a declaration would start a year later', () => {
		expect(find([old(), ...insurance()], [], [], '2027-04-12')).toHaveLength(1);
		expect(find([old(), ...insurance()], [], [], '2027-04-13')).toEqual([]);
	});

	it('proposes nothing with less than 13 months of history', () => {
		const rows = [tx('2025-12-01', -46_000), tx('2026-11-26', -46_000)];
		expect(find(rows, [], [], '2026-12-31')).toEqual([]);
		expect(find(rows, [], [], '2027-01-01')).toHaveLength(1);
	});

	it('leaves out income, adjustments, and a row dated after today', () => {
		expect(find([old(), tx('2025-04-12', 46_000), tx('2026-04-12', 46_000)])).toEqual([]);
		expect(
			find([old(), ...insurance().map((r) => ({ ...r, source: 'adjustment' as const }))])
		).toEqual([]);
		expect(
			find([old(), tx('2026-01-02', -100, 'X CLUB'), tx('2027-01-02', -100, 'X CLUB')])
		).toEqual([]);
	});

	it('leaves out what is declared, by name or by amount and date', () => {
		expect(find([old(), ...insurance()], [schedule()])).toEqual([]);
		expect(find([old(), ...insurance()], [schedule({ cadence: 'monthly' })])).toEqual([]);
		expect(find([old(), ...insurance()], [schedule({ label: 'The car' })])).toEqual([]);
		expect(
			find([old(), ...insurance()], [schedule({ label: 'The car', firstDate: '2026-09-01' })])
		).toHaveLength(1);
	});

	it('leaves out what was refused, by payment or by name once the payments are gone', () => {
		const rows = insurance();
		const refused = (over: Partial<StreamActionInput>): StreamActionInput => ({
			id: 'a',
			kind: 'exclude',
			direction: 'expense',
			normalizedLabel: 'other',
			anchorTransactionIds: [],
			dueDate: null,
			...over
		});
		expect(find([old(), ...rows], [], [refused({ anchorTransactionIds: [rows[1].id] })])).toEqual(
			[]
		);
		expect(
			find([old(), ...rows], [], [refused({ normalizedLabel: 'prlv sepa assurauto' })])
		).toEqual([]);
		expect(find([old(), ...rows], [], [refused({})])).toHaveLength(1);
	});

	it('reads 20,000 payments and stops at 100 proposals, in well under a second', () => {
		const word = (n: number) =>
			n.toString(26).replace(/[0-9a-p]/g, (c) => String.fromCharCode(97 + parseInt(c, 26)));
		const rows = Array.from({ length: 10_000 }, (_, i) => [
			tx('2025-04-12', -1_000, `shop ${word(i)}`),
			tx('2026-04-12', -1_000, `shop ${word(i)}`)
		]).flat();
		const start = performance.now();
		expect(find([old(), ...rows])).toHaveLength(100);
		expect(performance.now() - start).toBeLessThan(2_000);
	});
});

describe('the declared payment a proposal becomes', () => {
	it('links the last payment, and the next one up to 5 days off, once', () => {
		const rows = insurance();
		const declared = schedule({ label: yearlyScheduleLabel('PRLV SEPA ASSURAUTO', 'Assurauto') });
		const [flow] = withDeclaredFlows([], [declared], rows, TODAY);
		expect(flow.occurrenceIds).toEqual([rows[1].id]);
		expect(flow.lastDate).toBe('2026-04-12');

		const late = tx('2027-04-17', -51_000);
		const next = withDeclaredFlows([], [declared], [...rows, late], '2027-04-18');
		expect(next).toHaveLength(1);
		expect(next[0].occurrenceIds).toEqual([rows[1].id, late.id]);
	});

	it('takes a display name only when it still finds the payment', () => {
		expect(yearlyScheduleLabel('PRLV SEPA ASSURAUTO', 'Assurauto')).toBe('Assurauto');
		// A word the bank writes in the middle is hidden from the name shown.
		expect(yearlyScheduleLabel('PRLV SEPA MAAF AUTO', 'Prlv Maaf Auto')).toBe('Maaf Auto');
		// Cut at 28 characters, inside a word.
		expect(
			yearlyScheduleLabel('MUTUELLE GENERALE DES PROFESSIONS', 'Mutuelle Generale Des Profes')
		).toBe('Mutuelle generale des professions');
		expect(yearlyScheduleLabel('EDF', 'Expense')).toBe('Edf');
	});
});

it('proposes nothing that could not be declared or refused', () => {
	const twice = (label: string, amountCents = -9_000) => [
		old(),
		tx('2025-03-01', amountCents, label),
		tx('2026-03-01', amountCents, label)
	];
	expect(find(twice('CLUB VOILE'))).toHaveLength(1);
	// One word longer than a declared label can be.
	expect(find(twice('A'.repeat(130)))).toEqual([]);
	expect(find(twice('CLUB VOILE', -100_000_001))).toEqual([]);
	// No letter in the part a refusal stores.
	expect(find(twice(`${'1 '.repeat(100)}CLUB`))).toEqual([]);
});

it('stays fast on the largest history read, with long names', () => {
	const word = (n: number) => [...String(n)].map((digit) => 'abcdefghij'[+digit]).join('');
	const rows = [old()];
	for (let i = 0; i < 100; i++) {
		const label = `YEARLY ${word(i + 1000)}`;
		rows.push(tx('2025-03-01', -9_000, label), tx('2026-03-01', -9_000, label));
	}
	for (let i = rows.length; i < 20_000; i++) {
		rows.push(tx('2026-05-01', -500, `SHOP ${word(i)} ${'STREET '.repeat(60)}`));
	}
	const normalize = vi.spyOn(String.prototype, 'normalize');
	expect(find(rows)).toHaveLength(100);
	// Once a row, and a few times a proposal: never once a pair.
	expect(normalize.mock.calls.length).toBeLessThan(30_000);
	normalize.mockRestore();
});

it('sets aside a twelfth of the yearly expenses, rounded up', () => {
	expect(
		monthlySetAsideCents([
			schedule({ amountCents: 48_000 }),
			schedule({ amountCents: 1_000 }),
			schedule({ amountCents: 99_900, cadence: 'monthly' }),
			schedule({ amountCents: 99_900, direction: 'income' })
		])
	).toBe(4_084);
	expect(monthlySetAsideCents([])).toBe(0);
});
