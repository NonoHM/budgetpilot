import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import './layout.css';

// #1451: the root layout carries the member's base; every total on the dashboard reads it.
vi.mock('$app/state', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/state')>()),
	page: { data: { baseDenomination: { currency: 'JPY', exponent: 0 } } }
}));

import Page from './+page.svelte';
import type { ActionData, PageData } from './$types';

const data = {
	todayIso: '2026-06-17',
	user: { email: 'user@example.com', role: 'USER' },
	categoryOptions: [],
	month: '2026-07',
	period: {
		key: 'this-month',
		label: 'juillet 2026',
		from: new Date('2026-07-01T00:00:00.000Z'),
		to: new Date('2026-08-01T00:00:00.000Z'),
		fromDate: '2026-07-01',
		toDate: '2026-08-01',
		budgetMonth: '2026-07'
	},
	budgetSummaryAvailable: true,
	transactions: [],
	budgets: [],
	summary: {
		month: '2026-07',
		incomeCents: 123_456,
		expenseCents: 0,
		balanceCents: 0,
		categorySummaries: []
	},
	natureAnalysis: {
		incomeCents: 0,
		spendingCents: 0,
		investmentCents: 0,
		transferCents: 0,
		refundCents: 0,
		feeCents: 0,
		uncategorizedCents: 0
	},
	transfersLeftOutCount: 0,
	recentTransactions: [],
	insights: {
		alerts: [],
		alertOverflowCount: 0,
		unusualSpending: null,
		changedCharge: null,
		uncategorizedCount: 0
	},
	savingsGoals: [],
	savingsGoalsOverflowCount: 0,
	cashFlowForecast: {
		hasBalanceAnchor: false,
		days: [],
		todayIndex: 0,
		flows: [],
		emptyState: 'none-detected'
	},
	upcomingBills: {
		rows: [],
		overdueCount: 0,
		remainingExpenseCents: 0,
		// The period figures show only with the dashboard body (#1423).
		hasStreams: true,
		emptyState: null,
		todayIso: '2026-07-31'
	},
	accountSpan: { count: 0, firstDate: null, lastDate: null },
	converted: { count: 0, currencies: [] },
	leftOut: { count: 0, currencies: [] }
} as unknown as PageData;

describe('/ dashboard — totals in the member base (#1451)', () => {
	it('formats the income card in the base currency, with its exponent', async () => {
		const screen = await render(Page, { data, form: null as ActionData });

		// 123456 minor units at exponent 0 is 123 456 yen, not 1 234,56 €.
		await expect
			.element(
				screen.getByText(
					/^123[\s\u202f\u00a0]?456[\s\u202f\u00a0]*(¥|￥|JPY)$|^(¥|￥|JPY)[\s\u00a0]?123,456$/
				)
			)
			.toBeInTheDocument();
		expect(screen.container.textContent).not.toMatch(/1[\s\u202f\u00a0]?234,56/);
	});
});
