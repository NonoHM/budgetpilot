import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/reports') }));
vi.mock('$app/state', () => ({ page: at, navigating: { to: null }, updated: { current: false } }));

import '../layout.css';
import type { PageData } from './$types';
import Page from './+page.svelte';

const category = (name: string, share: number) => ({
	category: name,
	amountCents: share * 100,
	percentageOfExpenses: share,
	transactionCount: 1
});
const expense = (label: string, amountCents: number) => ({
	label,
	amountCents: -amountCents,
	category: 'Logement',
	splitIndicator: null
});
const recurring = (label: string, amountCents: number, count: number) => ({
	id: label,
	label,
	category: 'Logement',
	amountCents,
	totalAmountCents: amountCents * count,
	count,
	lastDate: '2026-07-01',
	confidence: 'haute'
});
const flow = (label: string, cents: number) => ({
	id: label,
	label,
	category: 'Logement',
	direction: 'expense',
	cadence: 'monthly',
	status: 'confirmed',
	confidence: 'high',
	averageAmountCents: cents,
	lastDate: '2026-07-01',
	feedsProjection: true
});
const show = (query = '') => {
	at.url = new URL(`http://localhost/reports${query}`);
	return render(Page, {
		data: {
			todayIso: '2026-06-17',
			view: at.url.searchParams.get('view') ?? 'period',
			baseDenomination: { currency: 'EUR', exponent: 2 },
			period: {
				key: 'this-month',
				label: 'juillet 2026',
				from: new Date('2026-07-01'),
				to: new Date('2026-08-01'),
				fromDate: '2026-07-01',
				toDate: '2026-08-01',
				budgetMonth: '2026-07'
			},
			categoryColors: {},
			periodQuery: 'period=this-month',
			report: {
				month: 'juillet 2026',
				incomeCents: 0,
				expenseCents: 100,
				balanceCents: 0,
				transactionCount: 1,
				transfersLeftOutCount: 0,
				expenseAveragePerDayCents: 0,
				savingsRate: null,
				topCategories: [category('Big', 0.6), category('Small', 0.4)],
				expenseCategoryCount: 2,
				largestExpenses: [expense('Dear', 900), expense('Cheap', 100)],
				recurringPayments: [recurring('Often', 100, 12), recurring('Rare', 500, 2)],
				natureAnalysis: {},
				takeaways: []
			},
			incomeExpenseByMonth: [],
			cashFlow: { income: [], expenses: [], totalCents: 0, leftOverCents: 0, beyondIncomeCents: 0 },
			cashFlowForecast: {
				hasBalanceAnchor: false,
				days: [],
				todayIndex: 0,
				flows: [900, 300, 500, 100].map((cents) => flow(`Flow ${cents}`, cents)),
				emptyState: null
			},
			forecastDays: 90,
			converted: { count: 0, currencies: [] },
			leftOut: { count: 0, currencies: [] }
		} as unknown as PageData
	});
};
const tables = () =>
	[...document.querySelectorAll('table')].filter(
		(table) => table.checkVisibility() && table.querySelector('thead a')
	);
const firstOf = () => tables().map((table) => table.querySelector('tbody td')!.textContent!.trim());
const links = () =>
	tables().flatMap((table) =>
		[...table.querySelectorAll('thead a')].map((a) => a.getAttribute('href'))
	);

describe('the short tables of the reports sort by amount (#1879)', () => {
	beforeEach(() => page.viewport(1280, 900));

	it('starts with the largest', async () => {
		await show();
		expect(firstOf()).toEqual(['Big', 'Dear', 'Often']);
	});

	it('turns one table over and leaves the others', async () => {
		await show('?expenses=amount:asc');
		expect(firstOf()).toEqual(['Big', 'Cheap', 'Often']);
		await show('?categories=amount:asc&recurring=average:desc');
		expect(firstOf().slice(-3)).toEqual(['Small', 'Dear', 'Rare']);
	});

	it('keeps the period and the order of the other tables in each link', async () => {
		await show('?period=last-month&expenses=amount:asc');
		expect(links()).toEqual([
			'/reports?period=last-month&expenses=amount%3Aasc&categories=amount%3Aasc',
			'/reports?period=last-month',
			'/reports?period=last-month&expenses=amount%3Aasc&recurring=average%3Adesc',
			'/reports?period=last-month&expenses=amount%3Aasc&recurring=total%3Aasc'
		]);
	});

	it('sorts every detected flow, not the three on show', async () => {
		await show('?view=forecast&flows=amount:asc');
		const rows = [...tables()[0].querySelectorAll('tbody tr')].map((row) =>
			row.querySelector('td')!.textContent!.trim()
		);
		expect(rows).toEqual(['Flow 100', 'Flow 300', 'Flow 500']);
	});

	it('gives the cards of a phone the same order', async () => {
		await page.viewport(390, 844);
		await show('?expenses=amount:asc');
		const text = document.body.innerText;
		expect(text.indexOf('Cheap')).toBeLessThan(text.indexOf('Dear'));
	});
});
