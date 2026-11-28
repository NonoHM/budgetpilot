import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { formatCents } from '$lib/domain/budget';
import { formatShortDate } from '$lib/domain/dateFormat';
import DashboardInsights from './DashboardInsights.svelte';
import type { DashboardInsights as DashboardInsightsData } from '$lib/server/dashboard/insights';

const alertInsights: DashboardInsightsData = {
	alerts: [
		{
			category: 'Alimentation',
			status: 'near_limit',
			spentCents: 24000,
			limitCents: 25000,
			remainingCents: 1000,
			remainingDays: 5,
			dailyPaceCents: 200,
			topExpenses: []
		}
	],
	alertOverflowCount: 0,
	unusualSpending: null,
	changedCharge: null,
	uncategorizedCount: 0
};

const emptyInsights: DashboardInsightsData = {
	alerts: [],
	alertOverflowCount: 0,
	unusualSpending: null,
	changedCharge: null,
	uncategorizedCount: 0
};

describe('DashboardInsights.svelte', () => {
	it('keeps the insights content collapsed by default when there is content to show', async () => {
		await render(DashboardInsights, {
			insights: alertInsights
		});

		const toggle = page.getByRole('button', { name: m.dashboard_insights_heading() });
		await expect.element(toggle).toHaveAttribute('aria-expanded', 'false');

		const content = document.getElementById('dashboard-insights-content');
		expect(content?.className).toContain('hidden');
	});

	it('reveals the insights content when the toggle is clicked', async () => {
		await render(DashboardInsights, {
			insights: alertInsights
		});

		const toggle = page.getByRole('button', { name: m.dashboard_insights_heading() });
		await toggle.click();

		await expect.element(toggle).toHaveAttribute('aria-expanded', 'true');
		const content = document.getElementById('dashboard-insights-content');
		expect(content?.className).not.toContain('hidden');
		await expect.element(page.getByText('Alimentation')).toBeInTheDocument();
	});

	it('lists what drove an alert, one row per contributor, in the order the server ranked them', async () => {
		const topExpenses = [
			{ label: 'SUPERMARCHE DU PORT', date: '2026-03-14', amountCents: -9050 },
			{ label: 'BOULANGERIE', date: '2026-03-02', amountCents: -2000 },
			{ label: 'MARCHE', date: '2026-03-09', amountCents: -1000 }
		];
		await render(DashboardInsights, {
			insights: { ...alertInsights, alerts: [{ ...alertInsights.alerts[0], topExpenses }] }
		});
		await page.getByRole('button', { name: m.dashboard_insights_heading() }).click();

		const list = page.getByRole('list', { name: m.dashboard_insights_top_expenses() });
		await expect.element(list).toBeVisible();
		const normalise = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
		// The whole row is compared, not fragments: a doubled or missing part must turn this red.
		const rows = list
			.getByRole('listitem')
			.elements()
			.map((row) => normalise(row.textContent));
		expect(rows).toEqual(
			topExpenses.map((expense) =>
				normalise(
					`${expense.label} ${formatShortDate(expense.date, getLocale())} ${formatCents(expense.amountCents)}`
				)
			)
		);
	});

	it('shows no contributor list for an alert with no contributors', async () => {
		await render(DashboardInsights, { insights: alertInsights });
		await page.getByRole('button', { name: m.dashboard_insights_heading() }).click();

		await expect.element(page.getByText('Alimentation')).toBeVisible();
		expect(
			page.getByRole('list', { name: m.dashboard_insights_top_expenses() }).elements()
		).toHaveLength(0);
	});

	// #1021 I3: the line names its window and what « typical » means, so neither word is left to
	// the reader. The whole sentence is compared, in each language, so a part doubled or dropped
	// turns it red; the words are literals, never read back from the catalogue under test.
	it('says what the unusual-spending line compares against, as one sentence', async () => {
		await render(DashboardInsights, {
			insights: {
				...emptyInsights,
				unusualSpending: {
					category: 'Loisirs',
					currentCents: 20000,
					baselineCents: 10000,
					baselineMonths: 3,
					increasePercentage: 100
				}
			}
		});
		await page.getByRole('button', { name: m.dashboard_insights_heading() }).click();

		// The whole row is the link, so its accessible name is the sentence itself.
		const link = page.getByRole('link', { name: /^Loisirs/ });
		await expect.element(link).toBeVisible();
		const normalise = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
		expect(normalise(link.element().textContent)).toBe(
			normalise(
				`Loisirs en hausse de 100% sur vos 3 derniers mois (${formatCents(20000)} contre ${formatCents(10000)} un mois type)`
			)
		);
		expect(link.element().getAttribute('href')).toContain('Loisirs');
	});

	it('words the unusual-spending line the same way in English', () => {
		const options = { locale: 'en' as const };
		expect(
			`${m.dashboard_insights_unusual_spending({ category: 'Leisure', percent: 100, months: 3 }, options)} ${m.dashboard_insights_unusual_spending_detail({ current: '€200.00', baseline: '€100.00' }, options)}`
		).toBe('Leisure up 100% vs your last 3 months (€200.00 vs a typical €100.00)');
	});

	// #1021 candidate 2: the line states the charge, its date and what the stream charged before,
	// never why (a price change, a plan change and a partial charge read the same in the data).
	// The whole sentence is compared, so a doubled or dropped part turns it red.
	it('states a recurring charge at a new amount with its date and usual amount, as one sentence', async () => {
		await render(DashboardInsights, {
			insights: {
				...emptyInsights,
				changedCharge: {
					label: 'Netflix',
					date: '2026-11-05',
					amountCents: 1599,
					usualMinCents: 1349,
					usualMaxCents: 1349,
					usualCount: 3,
					transactionIds: ['t1', 't2', 't3', 't4']
				}
			}
		});
		await page.getByRole('button', { name: m.dashboard_insights_heading() }).click();

		const link = page.getByRole('link', { name: /^Netflix/ });
		await expect.element(link).toBeVisible();
		const normalise = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
		expect(normalise(link.element().textContent)).toBe(
			normalise(
				`Netflix a prélevé ${formatCents(1599)} le ${formatShortDate('2026-11-05', getLocale())} (${formatCents(1349)} les 3 fois précédentes)`
			)
		);
		// The charges themselves, by id: no merchant string in the address (Upcoming bills' rule).
		expect(link.element().getAttribute('href')).toBe('/transactions?ids=t1%2Ct2%2Ct3%2Ct4');
	});

	it('states the usual range when the stream varied', async () => {
		await render(DashboardInsights, {
			insights: {
				...emptyInsights,
				changedCharge: {
					label: 'EDF',
					date: '2026-11-05',
					amountCents: 9000,
					usualMinCents: 6000,
					usualMaxCents: 6200,
					usualCount: 4,
					transactionIds: ['e1', 'e2', 'e3', 'e4', 'e5']
				}
			}
		});
		await page.getByRole('button', { name: m.dashboard_insights_heading() }).click();

		const link = page.getByRole('link', { name: /^EDF/ });
		const normalise = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
		expect(normalise(link.element().textContent)).toBe(
			normalise(
				`EDF a prélevé ${formatCents(9000)} le ${formatShortDate('2026-11-05', getLocale())} (${formatCents(6000)} à ${formatCents(6200)} les 4 fois précédentes)`
			)
		);
	});

	it('words the changed-charge line the same way in English', () => {
		const options = { locale: 'en' as const };
		expect(
			`${m.dashboard_insights_changed_charge({ merchant: 'Netflix', amount: '€15.99', date: 'Nov 5' }, options)} ${m.dashboard_insights_changed_charge_detail({ usual: '€13.49', count: 3 }, options)}`
		).toBe('Netflix charged €15.99 on Nov 5 (€13.49 the previous 3 times)');
	});

	it('renders nothing for the insights section when there is no content', async () => {
		await render(DashboardInsights, {
			insights: emptyInsights
		});

		expect(document.getElementById('dashboard-insights-content')).toBeNull();
	});
});
