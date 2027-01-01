import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { amount, named, outside, type CardValue } from '$lib/server/assistant/card';
import type { Chart } from '$lib/server/assistant/chart';
import type { AssistantCard } from '$lib/server/assistant/answer';
import { asksYearly, periodText, readVisual, visualText, type Drawing } from './visual';

const hidden = vi.hoisted(() => ({ on: false }));
vi.mock('$lib/money/amountsHidden.svelte', () => ({ amountsHidden: () => hidden.on }));
vi.mock('$lib/paraglide/runtime', async (original) => ({
	...(await original<object>()),
	getLocale: () => 'en'
}));

const TODAY = '2026-12-16';
// Dates write their year when it is not the current one.
beforeAll(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00Z`) }));
afterAll(() => vi.useRealTimers());

const eur = (major: number) => amount(Math.round(major * 100), { currency: 'EUR', exponent: 2 });
const draw = (
	tool: AssistantCard['tool'],
	data: Record<string, CardValue>,
	{
		chart,
		href = '/transactions',
		...options
	}: { chart?: Chart; href?: string; yearly?: boolean } = {}
) => readVisual({ tool, data, chart, href }, { today: TODAY, ...options });
const of = <K extends Drawing['kind']>(drawing: Drawing | undefined, kind: K) => {
	if (drawing?.kind !== kind) throw new Error(`drawn as ${drawing?.kind}`);
	return drawing as Extract<Drawing, { kind: K }>;
};
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const spending = (more: Record<string, CardValue>) => ({
	...DECEMBER,
	spent: eur(1000),
	transactions: 41,
	...more
});
const slice = (name: string, major: number, color?: string) => ({
	category: named(name, `/transactions?category=${name}`, color),
	amount: eur(major)
});

describe('the days of a caption', () => {
	it.each([
		['2026-12-01', '2026-12-31', 'December'],
		['2025-12-01', '2025-12-31', 'December 2025'],
		['2026-01-01', '2026-12-31', '2026'],
		['2026-07-01', '2026-12-31', 'July – December 2026'],
		['2028-02-01', '2028-02-29', 'February 2028']
	])('%s to %s is « %s »', (from, to, said) => {
		expect(periodText(from, to, TODAY).replace(/\s/g, ' ')).toBe(said);
	});
	it('says the days of anything else', () => {
		expect(periodText('2026-12-01', '2026-12-16', TODAY)).toMatch(/Dec 1\s–\s16/);
	});
});

describe('totals', () => {
	it('one category: the figure, how many rows, and the same days before', () => {
		const visual = draw('get_totals', spending({ category: named('Restaurants') }), {
			chart: {
				kind: 'before',
				period: { ...DECEMBER, spent: eur(1000) },
				before: { from: '2026-11-01', to: '2026-11-30', spent: eur(1142.1) }
			}
		});
		expect(visual).toMatchObject({
			kind: 'figure',
			caption: 'Restaurants · December',
			figure: '€1,000.00',
			beside: '41 transactions',
			note: { text: '-€142.10 compared with November' }
		});
		expect(visual.drawing).toBeUndefined();
	});

	it('says which days are compared while the period runs', () => {
		const { note } = draw('get_totals', spending({ still_running: true }), {
			chart: {
				kind: 'before',
				period: { from: '2026-12-01', to: '2026-12-16', spent: eur(600) },
				before: { from: '2026-11-01', to: '2026-11-16', spent: eur(500) }
			}
		});
		expect(note?.text).toMatch(/^\+€100\.00 over Dec 1\s–\s16, compared with Nov 1\s–\s16$/);
	});

	it('a shop: the text looked for, never « Spending » alone', () => {
		const { caption } = draw('get_totals', spending({}), { href: '/transactions?q=netstream' });
		expect(caption).toContain('netstream');
	});

	it('by category: the four largest, the rest as one, adding up to the figure', () => {
		const visual = draw(
			'get_totals',
			spending({
				spent_by_category: {
					list: [
						slice('Housing', 500, '#111111'),
						slice('Food', 200),
						slice('Fun', 100),
						slice('Car', 90),
						slice('Gifts', 60),
						slice('Pets', 40)
					],
					others: eur(10)
				}
			})
		);
		expect(visual.kind).toBe('split');
		const { rows } = of(visual.drawing, 'bars');
		expect(rows.map(({ label, text, aside }) => [label, text, aside])).toEqual([
			['Housing', '€500.00', '50%'],
			['Food', '€200.00', '20%'],
			['Fun', '€100.00', '10%'],
			['Car', '€90.00', '9%'],
			['Others', '€110.00', '11%']
		]);
		expect(rows[0]).toMatchObject({ share: 100, color: '#111111' });
		expect(rows[0].href).toContain('Housing');
		expect(rows[4].href).toBeUndefined();
	});

	it('five categories are five lines, not four and « others » for one', () => {
		const list = ['a', 'b', 'c', 'd', 'e'].map((name) => slice(name, 200));
		const { drawing } = draw('get_totals', spending({ spent_by_category: { list } }));
		expect(of(drawing, 'bars').rows.map(({ label }) => label)).toEqual(['a', 'b', 'c', 'd', 'e']);
	});

	it('both sides: what was set aside, or what was spent above income', () => {
		const both = { ...spending({}), received: eur(1500) };
		expect(draw('get_totals', { ...both, left_over: eur(500) })).toMatchObject({
			kind: 'cash',
			caption: 'Set aside · December',
			figure: '€500.00'
		});
		const over = draw('get_totals', {
			...both,
			received: eur(800),
			spent_more_than_received_by: eur(200)
		});
		expect(over).toMatchObject({ caption: 'Spending above income · December', figure: '€200.00' });
		expect(of(over.drawing, 'bars').rows.map(({ share }) => share)).toEqual([80, 100]);
	});

	it('a name with money both ways: both bars, and which one the figure is', () => {
		const visual = draw('get_totals', {
			...spending({ category: named('Health'), spent: eur(30) }),
			received: eur(50)
		});
		expect(visual).toMatchObject({ caption: 'Health · December', beside: 'Income' });
		expect(visual.figure).toBe('€50.00');
		expect(of(visual.drawing, 'bars').rows.map(({ text }) => text)).toEqual(['€50.00', '€30.00']);
	});

	it('a category with nothing received is its spending alone', () => {
		const visual = draw('get_totals', {
			...spending({ category: named('Food') }),
			received: eur(0)
		});
		expect(visual).toMatchObject({ kind: 'figure', figure: '€1,000.00' });
	});

	it('a name with money in alone says that it is income', () => {
		const refund = { ...spending({ category: named('Food'), spent: eur(0) }), received: eur(45) };
		expect(draw('get_totals', refund)).toMatchObject({
			caption: 'Food, Income · December',
			figure: '€45.00'
		});
	});

	it('transfers left out are said under a name or a zero, and not under a month of spending', () => {
		const left = { transfers_left_out: 3 };
		const note = (more: object) => draw('get_totals', spending({ ...left, ...more })).note;
		expect(note({})).toBeUndefined();
		const said = { text: 'Transfers not counted: 3' };
		expect(note({ category: named('Savings') })).toEqual(said);
		expect(note({ spent: eur(0), transactions: 0 })).toEqual(said);
		const before = draw('get_totals', spending({ ...left, category: named('Savings') }), {
			chart: {
				kind: 'before',
				period: { ...DECEMBER, spent: eur(5) },
				before: { from: '2026-11-01', to: '2026-11-30', spent: eur(5) }
			}
		});
		expect(before.note?.text).toBe('The same as November · Transfers not counted: 3');
	});

	it('no row: says so, and draws nothing', () => {
		expect(
			draw('get_totals', { ...spending({}), spent: eur(0), received: eur(0), transactions: 0 })
		).toMatchObject({ beside: 'No transactions' });
		expect(
			draw('get_totals', { ...spending({}), spent: eur(0), received: eur(0), transactions: 0 })
				.drawing
		).toBeUndefined();
	});

	const sixMonths = (side: 'spent' | 'both'): Chart => ({
		kind: 'months',
		average: { months: 5, spent: eur(74) },
		...(side === 'spent' && { limit: eur(80) }),
		months: [62, 91, 54, 73.5, 48, 115.5].map((major, index) => ({
			month: `2026-${String(index + 7).padStart(2, '0')}`,
			transactions: index === 0 ? 1 : 3,
			spent: eur(major),
			...(side === 'both' && { received: eur(231) })
		}))
	});

	it('month by month: the total, the average, and the budget each bar is held to', () => {
		const visual = draw(
			'get_totals',
			{
				from: '2026-07-01',
				to: '2026-12-31',
				spent: eur(444),
				category: named('Food'),
				transactions: 16
			},
			{ chart: sixMonths('spent') }
		);
		expect(visual).toMatchObject({
			kind: 'months',
			figure: '€444.00',
			note: { text: '€74.00 a month on average before December' }
		});
		const { months, limit } = of(visual.drawing, 'months');
		expect(months.map(({ sides }) => sides[0].over)).toEqual([
			false,
			true,
			false,
			false,
			false,
			true
		]);
		expect(months[1]).toMatchObject({ short: 'Aug', name: 'August', count: '3 transactions' });
		expect(months[1].label).toBe('August, €91.00, Over by €11.00, 3 transactions');
		// The line and the bars share one scale.
		expect(limit!.height).toBeGreaterThan(months[3].sides[0].height);
		expect(limit!.height).toBeLessThan(months[1].sides[0].height);
		expect(Math.max(...months.map(({ sides }) => sides[0].height))).toBeLessThan(100);
	});

	it('month by month: « on average » alone when every month is in it, over the months drawn', () => {
		const chart = sixMonths('spent') as Extract<Chart, { kind: 'months' }>;
		const visual = draw(
			'get_totals',
			{ from: '2026-01-01', to: '2026-12-31', spent: eur(444), category: named('Food') },
			{ chart: { ...chart, average: { months: 6, spent: eur(74) } } }
		);
		expect(visual.note).toEqual({ text: '€74.00 a month on average' });
		// Asked about the year, and the first transaction is in July.
		expect(visual.caption.replace(/\s/g, ' ')).toBe('Food · July – December 2026');
	});

	it('month by month, both sides: two bars that say which is which', () => {
		const { drawing } = draw(
			'get_totals',
			{
				from: '2026-07-01',
				to: '2026-12-31',
				spent: eur(444),
				received: eur(1386),
				left_over: eur(942),
				transactions: 16
			},
			{ chart: sixMonths('both') }
		);
		const [first] = of(drawing, 'months').months;
		expect(first.sides.map(({ tone }) => tone)).toEqual(['in', 'out']);
		expect(first.label).toBe('July, Income €231.00, Spending €62.00, 1 transaction');
	});
});

it('two periods: the change, and the rows that changed most with both amounts', () => {
	const visual = draw('compare_periods', {
		period: { ...DECEMBER, spent: eur(900), received: eur(0) },
		compared_with: { from: '2026-11-01', to: '2026-11-30', spent: eur(1000), received: eur(0) },
		spending: { fell_by: eur(100) },
		spending_that_changed_most: [
			{
				category: named('Shopping', '/transactions?a'),
				period: eur(50),
				compared_with: eur(250),
				fell_by: eur(200)
			},
			{
				category: named('Food', '/transactions?b'),
				period: eur(150),
				compared_with: eur(50),
				rose_by: eur(100)
			}
		]
	});
	expect(visual).toMatchObject({
		caption: 'December, compared with November',
		figure: '-€100.00',
		beside: 'of spending'
	});
	expect(of(visual.drawing, 'pairs').rows).toMatchObject([
		{ label: 'Shopping', change: '-€200.00', share: 20, beforeShare: 100 },
		{ label: 'Food', change: '+€100.00', share: 60, beforeShare: 20 }
	]);
});

it('two periods that cannot be compared: both totals, and no change', () => {
	const visual = draw('compare_periods', {
		period: { ...DECEMBER, spent: eur(900), received: eur(0) },
		compared_with: { from: '2026-11-01', to: '2026-11-30', spent: eur(1000), received: eur(0) },
		no_comparison: 'rows without an exchange rate are missing from a period'
	});
	expect(visual.figure).toBe('€900.00');
	expect(of(visual.drawing, 'bars').rows).toHaveLength(2);
});

describe('transactions', () => {
	const row = (label: string, major: number, kind = 'expense') => ({
		date: '2026-12-03',
		label: outside(label),
		kind,
		amount: eur(major)
	});
	it('three rows at most, and the total of all of them', () => {
		const visual = draw(
			'find_transactions',
			{
				...DECEMBER,
				found: 41,
				total: eur(1286.4),
				transactions: [row('RENT', 680), row('SHOP', 124.1), row('GARAGE', 77.5), row('BOOKS', 20)]
			},
			{ href: '/transactions?type=expense' }
		);
		expect(visual).toMatchObject({
			caption: 'Spending · December',
			figure: '€1,286.40',
			beside: '41 transactions'
		});
		expect(of(visual.drawing, 'rows').rows.map(({ label }) => label)).toEqual([
			'RENT',
			'SHOP',
			'GARAGE'
		]);
	});
	it('both kinds: no total, and a sign on each row', () => {
		const visual = draw('find_transactions', {
			...DECEMBER,
			found: 2,
			transactions: [row('SALARY', 2000, 'income'), row('RENT', 680)]
		});
		expect(visual.figure).toBe('2 transactions');
		expect(of(visual.drawing, 'rows').rows.map(({ text }) => text)).toEqual([
			'+€2,000.00',
			'-€680.00'
		]);
	});
	it('says what the list was narrowed to', () => {
		const { caption } = draw(
			'find_transactions',
			{ ...DECEMBER, found: 1, from_amount: eur(100), total: eur(120), transactions: [] },
			{ href: '/transactions?category=Food&q=oak' }
		);
		expect(caption).toMatch(/^“oak”, Food from €100\.00 · December$/);
	});
	it('a name received says that it is income, and the transfers left out are said', () => {
		const list = {
			...DECEMBER,
			found: 1,
			total: eur(120),
			transactions: [],
			transfers_left_out: 2
		};
		expect(
			draw('find_transactions', list, { href: '/transactions?type=income&q=oak' })
		).toMatchObject({
			caption: '“oak”, Income · December',
			note: { text: 'Transfers not counted: 2' }
		});
		expect(draw('find_transactions', list).note).toBeUndefined();
	});
	it('nothing found', () => {
		const visual = draw('find_transactions', {
			...DECEMBER,
			found: 0,
			total: eur(0),
			transactions: []
		});
		expect(visual.figure).toBe('No transactions');
		expect(visual.drawing).toBeUndefined();
	});
});

describe('budgets', () => {
	const budget = (name: string, spent: number, limit: number) => ({
		category: named(name),
		limit: eur(limit),
		spent: eur(spent)
	});
	it('all of them: how many are over, and the three to look at first', () => {
		const visual = draw('get_budgets', {
			month: '2026-12',
			budgets: [
				budget('Car', 20, 120),
				budget('Food', 250, 300),
				budget('Fun', 10, 100),
				budget('Restaurants', 115.5, 80)
			]
		});
		expect(visual).toMatchObject({ figure: '1 over', beside: 'of 4' });
		expect(
			of(visual.drawing, 'gauges').rows.map(({ label, over, tone }) => [label, over, tone])
		).toEqual([
			['Restaurants', true, 'danger'],
			['Food', false, 'warning'],
			['Car', false, 'ok']
		]);
	});
	it('one of them: what is over, and its largest rows', () => {
		const visual = draw(
			'get_budgets',
			{
				month: '2026-12',
				category: named('Restaurants'),
				budgets: [budget('Restaurants', 115.5, 80)]
			},
			{
				chart: {
					kind: 'rows',
					transactions: 3,
					largest: [{ date: '2026-12-03', label: outside('PIZZA'), amount: eur(45) }]
				}
			}
		);
		expect(visual).toMatchObject({ kind: 'budget', figure: '€115.50', beside: 'of €80.00' });
		expect(of(visual.drawing, 'gauge')).toMatchObject({
			percent: 100,
			over: true,
			text: 'Over by €35.50',
			rows: [{ label: 'PIZZA', text: '€45.00' }]
		});
	});
	it('more than the card holds, all over: « more than » those, out of all of them', () => {
		const budgets = Array.from({ length: 15 }, (_, index) => budget(`B${index}`, 20, 10));
		const over = (more: object, list = budgets) =>
			draw('get_budgets', { month: '2026-12', budgets: list, ...more });
		expect(over({ budgets_in_all: 20 })).toMatchObject({ figure: '15+ over', beside: 'of 20' });
		expect(over({})).toMatchObject({ figure: '15 over', beside: 'of 15' });
		expect(
			over({ budgets_in_all: 20 }, [...budgets.slice(1), budget('Calm', 1, 10)])
		).toMatchObject({ figure: '14 over' });
	});
	it('says that there are others in another currency', () => {
		const data = { month: '2026-12', budgets_in_another_currency: 2 };
		expect(draw('get_budgets', { ...data, budgets: [budget('Car', 20, 120)] }).note).toEqual({
			text: 'In another currency: 2'
		});
		expect(draw('get_budgets', { ...data, budgets: [] }).figure).toBe('Budget in another currency');
	});
	it('none set', () => {
		expect(
			draw('get_budgets', { month: '2026-12', category: named('Pets'), no_budget: 'none' })
		).toMatchObject({ kind: 'none', caption: 'Pets · December', figure: 'No budget' });
	});
});

describe('recurring payments', () => {
	const bill = (
		name: string,
		major: number,
		date: string,
		more: Record<string, CardValue> = {}
	) => ({
		name: outside(name),
		kind: 'expense',
		amount: eur(major),
		every: 'monthly',
		date,
		...more
	});
	const month = {
		month: '2026-12',
		still_to_pay: eur(115.48),
		still_to_receive: eur(2000),
		still_to_come: [
			bill('Salary', 2000, '2026-12-28', { kind: 'income' }),
			bill('Power', 72, '2026-12-10', { late: true }),
			bill('Internet', 29.99, '2026-12-22'),
			bill('Video', 13.49, '2026-12-31')
		],
		uncertain_and_not_counted: [],
		already_paid_or_received: [bill('Insurance', 600, '2026-12-02', { every: 'yearly' })],
		ignored_by_the_member: []
	};
	it('what is left to pay, on the days that are left', () => {
		const visual = draw('get_recurring_payments', month);
		expect(visual).toMatchObject({ kind: 'bills', figure: '€115.48', beside: '3 bills' });
		const { rows, end } = of(visual.drawing, 'rows');
		expect(end).toBe('Dec 31');
		expect(rows.map(({ label, at, date }) => [label, at, date])).toEqual([
			['Power', 0, 'Late'],
			['Internet', 0.4, 'Dec 22'],
			['Video', 1, 'Dec 31']
		]);
	});
	it('what they cost in a year, the dearest first, each at its own pace', () => {
		const visual = draw('get_recurring_payments', month, { yearly: true });
		expect(visual).toMatchObject({ kind: 'subs', beside: 'a year at least', figure: '€1,985.76' });
		expect(of(visual.drawing, 'bars').rows.map(({ label, text }) => [label, text])).toEqual([
			['Power', '€864.00'],
			['Insurance', '€600.00'],
			['Internet', '€359.88']
		]);
	});
	it('two payments with one label are two, and the weeks of one payment are one', () => {
		const week = (date: string, major = 10) => bill('Market', major, date, { every: 'weekly' });
		const visual = draw(
			'get_recurring_payments',
			{
				...month,
				still_to_come: [
					bill('INSURER', 20, '2026-12-20'),
					bill('INSURER', 30, '2026-12-21'),
					bill('INSURER', 30, '2026-12-21'),
					week('2026-12-18'),
					week('2026-12-25', 12)
				],
				already_paid_or_received: []
			},
			{ yearly: true }
		);
		expect(visual.figure).toBe('€1,120.00');
		expect(of(visual.drawing, 'bars').rows.map(({ label, text }) => [label, text])).toEqual([
			['Market', '€520.00'],
			['INSURER', '€360.00'],
			['INSURER', '€240.00']
		]);
	});
	it('a rent paid on the 1st and the 31st is one rent, and a guess of the app is not in the sum', () => {
		const visual = draw(
			'get_recurring_payments',
			{
				...month,
				still_to_come: [bill('Gym', 20, '2026-12-20')],
				already_paid_or_received: [
					bill('Rent', 1010, '2026-12-31'),
					bill('Rent', 1000, '2026-12-01')
				],
				uncertain_and_not_counted: [bill('Maybe', 500, '2026-12-22')]
			},
			{ yearly: true }
		);
		expect(visual.figure).toBe('€12,360.00');
	});
	it('no bill for sure: says that there are uncertain ones', () => {
		const visual = draw('get_recurring_payments', {
			...month,
			still_to_pay: eur(0),
			still_to_come: [],
			uncertain_and_not_counted: [bill('Maybe', 500, '2026-12-22')]
		});
		expect(visual).toMatchObject({
			beside: 'No bills',
			note: { text: 'Uncertain, not counted: 1' }
		});
	});
	it('a list the server cut is counted as « more than »', () => {
		const bills = (length: number) =>
			draw('get_recurring_payments', {
				...month,
				still_to_come: Array.from({ length }, () => bill('Power', 1, '2026-12-20'))
			}).beside;
		expect(bills(14)).toBe('14 bills');
		expect(bills(15)).toBe('15+ bills');
	});
	it('the last day of the month has no line of days', () => {
		const visual = readVisual(
			{ tool: 'get_recurring_payments', data: month, href: '/upcoming-bills' },
			{ today: '2026-12-31' }
		);
		expect(of(visual.drawing, 'rows').end).toBeUndefined();
	});
});

describe('the forecast', () => {
	const day = (date: string, major: number, planned?: [string, 'expense' | 'income', number]) => ({
		date,
		balance: eur(major),
		...(planned && {
			planned: [{ label: outside(planned[0]), kind: planned[1], amount: eur(planned[2]) }]
		})
	});
	it('its lowest day, marked, and what is planned', () => {
		const visual = draw(
			'get_forecast',
			{ first_day_below_zero: '2026-12-18' },
			{
				chart: {
					kind: 'balance',
					days: [
						day('2026-12-16', 100),
						day('2026-12-17', 50, ['Internet', 'expense', 50]),
						day('2026-12-18', -50),
						day('2026-12-19', 1950, ['Salary', 'income', 2000])
					]
				}
			}
		);
		expect(visual).toMatchObject({
			caption: 'Lowest point · Dec 18',
			figure: '-€50.00',
			note: { bad: true, text: 'Below zero from Dec 18' }
		});
		const curve = of(visual.drawing, 'curve');
		expect(curve.marked).toBe(2);
		expect(curve.points[2].top).toBe(100);
		expect(curve.zero).toBeLessThan(100);
		expect(curve.points[1].planned).toEqual([{ label: 'Internet', text: '-€50.00' }]);
		expect(curve.points[3].label).toBe('Dec 19, €1,950.00, Salary +€2,000.00');
		expect(curve.points.every(({ top }) => top >= 0 && top <= 100)).toBe(true);
	});
	it('never below zero: says so', () => {
		const chart: Chart = { kind: 'balance', days: [day('2026-12-16', 100), day('2026-12-17', 50)] };
		expect(draw('get_forecast', {}, { chart }).note).toEqual({ text: 'Never goes below zero' });
	});
	it('no balance recorded', () => {
		expect(draw('get_forecast', { no_balance: 'x' })).toMatchObject({
			kind: 'none',
			figure: 'No balance recorded'
		});
	});
});

describe('net worth', () => {
	it('over a period: the end, and the change since the start', () => {
		const visual = draw(
			'get_net_worth',
			{
				start: { date: '2025-12-31', total: eur(1000) },
				end: { date: '2026-12-16', total: eur(1200) }
			},
			{
				chart: {
					kind: 'worth',
					points: [
						{ date: '2025-12-31', total: eur(1000) },
						{ date: '2026-01-31', total: eur(900) },
						{ date: '2026-12-16', total: eur(1200) }
					]
				}
			}
		);
		expect(visual).toMatchObject({
			figure: '€1,200.00',
			note: { text: '+€200.00 since Dec 31, 2025' }
		});
		const curve = of(visual.drawing, 'curve');
		expect(curve).toMatchObject({ marked: 2 });
		expect(curve.zero).toBeUndefined();
		expect(curve.points.map(({ change }) => change)).toEqual([undefined, '-€100.00', '+€300.00']);
	});
	it('a flat line is not drawn: « unchanged » says it', () => {
		const points = ['2026-10-31', '2026-11-30'].map((date) => ({ date, total: eur(0) }));
		const visual = draw(
			'get_net_worth',
			{ start: points[0], end: points[1] },
			{ chart: { kind: 'worth', points } }
		);
		expect(visual.drawing).toBeUndefined();
		expect(visual.note).toEqual({ text: 'Unchanged since Oct 31' });
	});
	it('says which accounts it could not count, and no change since the very day', () => {
		const day = { date: '2026-12-16', total: eur(10) };
		expect(draw('get_net_worth', { start: day, end: day }).note).toBeUndefined();
		expect(draw('get_net_worth', { start: day, end: day, accounts_not_counted: 2 }).note).toEqual({
			text: 'Accounts not counted: 2'
		});
	});
	it('now: the largest accounts, a debt with its sign', () => {
		const visual = draw('get_net_worth', {
			total: eur(800),
			accounts: [
				{ name: outside('Loan'), type: 'loan or debt', owed: eur(100) },
				{ name: outside('Current'), type: 'checking', balance: eur(900) }
			]
		});
		expect(visual.more).toBeUndefined();
		const account = (name: string, major: number, more: object = {}) => ({
			name: outside(name),
			type: 'checking',
			balance: eur(major),
			...more
		});
		const many = draw('get_net_worth', {
			total: eur(800),
			accounts: [
				account('A', 4),
				account('B', 3),
				account('C', 2),
				account('Livret', 1, { asked_about: true })
			],
			accounts_in_all: 20
		});
		expect(many.more).toBe(17);
		expect(of(many.drawing, 'rows').rows.map(({ label }) => label)).toEqual(['Livret', 'A', 'B']);
		expect(of(visual.drawing, 'rows').rows).toMatchObject([
			{ label: 'Current', text: '€900.00' },
			{ label: 'Loan', text: '-€100.00', date: 'Owed' }
		]);
	});
});

describe('goals', () => {
	const goal = (
		name: string,
		percent: number,
		status: string,
		more: Record<string, CardValue> = {}
	) => ({
		goal: named(name),
		target: eur(3000),
		saved: eur(30 * percent),
		progress: { percent },
		status,
		...more
	});
	it('the one asked about, among others', () => {
		const visual = draw('get_goals', {
			goals: [
				goal('Japan', 60, 'in_progress', {
					asked_about: true,
					due: '2027-06-30',
					needed_each_month: eur(200)
				}),
				goal('Car', 10, 'behind schedule')
			]
		});
		expect(visual).toMatchObject({ caption: 'Japan', figure: '€1,800.00', beside: 'of €3,000.00' });
		expect(of(visual.drawing, 'gauge').text).toBe('60% · June 2027, at €200.00 a month');
	});
	it('several: those behind first', () => {
		const visual = draw('get_goals', {
			goals: [goal('Japan', 60, 'in_progress'), goal('Car', 10, 'behind schedule')]
		});
		expect(visual).toMatchObject({ figure: '1 behind', beside: 'of 2' });
		expect(of(visual.drawing, 'gauges').rows.map(({ label }) => label)).toEqual(['Car', 'Japan']);
	});
	it('a list the server cut may hold more late ones than it shows', () => {
		const late = Array.from({ length: 13 }, (_, index) => goal(`G${index}`, 1, 'behind schedule'));
		const asked = [1, 2].map((n) => goal(`A${n}`, 1, 'in_progress', { asked_about: true }));
		const figure = (goals: object[]) =>
			draw('get_goals', { goals: goals as never, goals_in_all: 20 }).figure;
		expect(figure([...asked, ...late])).toBe('13+ behind');
		expect(figure([...asked, ...late.slice(1), goal('calm', 1, 'in_progress')])).toBe('12 behind');
	});
	it('none', () => {
		expect(draw('get_goals', { goals: [] })).toMatchObject({ kind: 'none', figure: 'No goals' });
	});
});

it('says what it could not count', () => {
	const { leftOut } = draw(
		'get_totals',
		spending({ not_counted: { rows: 2, currencies: [named('JPY')], why: 'no exchange rate' } })
	);
	expect(leftOut).toEqual({ count: 2, currencies: ['JPY'] });
});

it('says what either side of a comparison could not count', () => {
	const side = (rows: number, currency: string) => ({
		spent: eur(1),
		not_counted: { rows, currencies: [named(currency)], why: 'no exchange rate' }
	});
	const { leftOut } = draw('compare_periods', {
		period: { ...DECEMBER, ...side(2, 'JPY') },
		compared_with: { from: '2026-11-01', to: '2026-11-30', ...side(3, 'JPY') },
		no_comparison: 'rows are missing'
	});
	expect(leftOut).toEqual({ count: 5, currencies: ['JPY'] });
});

it('the figure is said whole: what it is, the figure, and its note', () => {
	const visual = draw(
		'get_forecast',
		{},
		{
			chart: { kind: 'balance', days: [{ date: '2026-12-16', balance: eur(5) }] }
		}
	);
	expect(visualText(visual)).toBe('Lowest point · Today, €5.00. Never goes below zero');
});

it('writes no amount in discreet mode, spoken labels included', () => {
	hidden.on = true;
	try {
		const said = JSON.stringify(
			draw(
				'get_totals',
				spending({ spent_by_category: { list: [slice('Housing', 678.9), slice('Food', 321.1)] } })
			)
		);
		expect(said).toContain('●●●●');
		expect(said).not.toMatch(/678|321|1,000/);
	} finally {
		hidden.on = false;
	}
});

it.each([
	['Comment baisser les factures ?', true],
	['How can the bills be lowered?', true],
	['Combien coûtent les abonnements par an ?', true],
	['Que reste-t-il à payer ce mois-ci ?', false],
	['What is left to pay this month?', false]
])('« %s » is about the cost in a year: %s', (question, yearly) => {
	expect(asksYearly(question)).toBe(yearly);
});
