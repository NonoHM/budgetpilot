import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';

// #1451: the root layout carries the member's base; every report total reads it.
vi.mock('$app/state', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/state')>()),
	page: { data: { baseDenomination: { currency: 'JPY', exponent: 0 } } }
}));

import Page from './+page.svelte';
import type { PageData } from './$types';

const PERIOD = {
	key: 'this-month',
	label: 'juillet 2026',
	from: new Date('2026-07-01T00:00:00.000Z'),
	to: new Date('2026-08-01T00:00:00.000Z'),
	fromDate: '2026-07-01',
	toDate: '2026-08-01',
	budgetMonth: '2026-07'
};

const data = {
	todayIso: '2026-06-17',
	view: 'period',
	user: { email: 'user@example.com', role: 'USER' },
	month: PERIOD.budgetMonth,
	period: PERIOD,
	categoryColors: {},
	periodQuery: 'period=this-month',
	report: {
		month: PERIOD.label,
		incomeCents: 123_456,
		expenseCents: 0,
		balanceCents: 0,
		transactionCount: 1,
		transfersLeftOutCount: 0,
		expenseAveragePerDayCents: 0,
		savingsRate: null,
		topCategories: [],
		expenseCategoryCount: 0,
		largestExpenses: [],
		recurringPayments: [],
		natureAnalysis: {
			incomeCents: 0,
			spendingCents: 0,
			investmentCents: 0,
			transferCents: 0,
			refundCents: 0,
			feeCents: 0,
			uncategorizedCents: 0
		},
		takeaways: []
	},
	categories: [],
	incomeExpenseByMonth: [],
	cashFlow: { income: [], expenses: [], totalCents: 0, leftOverCents: 0, beyondIncomeCents: 0 },
	cashFlowForecast: {
		hasBalanceAnchor: false,
		days: [],
		todayIndex: 0,
		flows: [],
		emptyState: 'none-detected'
	},
	forecastHorizonMonths: 3,
	converted: { count: 0, currencies: [] },
	leftOut: { count: 0, currencies: [] }
} as unknown as PageData;

describe('/reports — totals in the member base (#1451)', () => {
	it('formats the income KPI in the base currency, with its exponent', async () => {
		const screen = await render(Page, { data });

		await expect
			.element(
				screen
					.getByText(
						/^123[\s\u202f\u00a0]?456[\s\u202f\u00a0]*(¥|￥|JPY)$|^(¥|￥|JPY)[\s\u00a0]?123,456$/
					)
					.first()
			)
			.toBeInTheDocument();
		expect(screen.container.textContent).not.toMatch(/1[\s\u202f\u00a0]?234,56/);
	});
});
