import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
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
	it('shows what needs review on arrival, under a heading, with no toggle to open first (#1295)', async () => {
		await render(DashboardInsights, {
			insights: alertInsights
		});

		await expect
			.element(page.getByRole('heading', { level: 2, name: m.dashboard_insights_heading() }))
			.toBeVisible();
		await expect.element(page.getByText('Alimentation')).toBeVisible();
		expect(document.querySelectorAll('[aria-expanded]')).toHaveLength(0);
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

		const list = page.getByRole('list', { name: m.dashboard_insights_top_expenses() });
		// #1295: folded on arrival, so two alerts do not push the dashboard a screen down at 390.
		await expect.element(page.getByText('SUPERMARCHE DU PORT')).not.toBeVisible();
		await page.getByText(m.dashboard_insights_top_expenses(), { exact: true }).click();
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

	// #1744: on a phone the overrun of a large budget left the card. It takes its own line instead.
	it.each([
		['ordinary amounts on one line', 390, 41550, 38000, 1],
		['ordinary amounts on one line', 320, 41550, 38000, 1],
		['very large amounts inside the card', 390, 102550000000, 95000000000, 2]
	])('holds %s at %i', async (_, screen, spentCents, limitCents, lines) => {
		const { container } = await render(DashboardInsights, {
			insights: {
				...alertInsights,
				alerts: [{ ...alertInsights.alerts[0], status: 'over_budget', spentCents, limitCents }]
			}
		});
		await document.fonts.ready;
		const row = container.querySelector('.justify-between .text-sm.font-semibold')!.parentElement!;
		const natural = [...row.children].reduce((sum, child) => {
			const range = document.createRange();
			range.selectNodeContents(child);
			return sum + range.getBoundingClientRect().width;
		}, 0);
		// At 320 the two just fit, with the 4 px between them, the padding and the border. Measured,
		// since the text is a few pixels wider where the browser rounds each character.
		(container as HTMLElement).style.width =
			screen === 390 ? '330px' : `${Math.ceil(natural) + 4 + 34 + 1}px`;
		const [name, amount] = [...row.children].map((element) => element.getBoundingClientRect());
		const card = container.querySelector('.border-rose-200')!.getBoundingClientRect();
		expect(amount.right).toBeLessThanOrEqual(card.right - 16);
		expect(amount.top >= name.bottom - 1 ? 2 : 1).toBe(lines);
	});

	it('holds the largest expenses of an alert inside the card once opened', async () => {
		const { container } = await render(DashboardInsights, {
			insights: {
				...alertInsights,
				alerts: [
					{
						...alertInsights.alerts[0],
						topExpenses: [
							{
								label: 'AGENCE LUMEN LOYER DU MOIS',
								date: '2026-03-14',
								amountCents: -725125000000
							}
						]
					}
				]
			}
		});
		(container as HTMLElement).style.width = '330px';
		container.querySelector('details')!.open = true;
		await document.fonts.ready;
		const card = container.querySelector('.border-amber-200')!.getBoundingClientRect();
		const amount = container.querySelector('details li span:last-child')!;
		const range = document.createRange();
		range.selectNodeContents(amount);
		expect(range.getBoundingClientRect().width).toBeGreaterThan(100);
		expect(range.getBoundingClientRect().right).toBeLessThanOrEqual(card.right - 16);
		// The card itself must not grow with what it holds.
		expect(card.right).toBeLessThanOrEqual(
			(container as HTMLElement).getBoundingClientRect().left + 330
		);
	});
});
