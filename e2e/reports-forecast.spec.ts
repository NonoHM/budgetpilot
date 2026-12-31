import { expect, test } from './fixtures';
import { SEEDED_BUDGET_CATEGORY } from './seed';
import * as m from '../src/lib/paraglide/messages';

// How far the forecast of /reports looks is chosen on it (#1739) and kept by the browser. The section
// renders only with a confirmed flow: three occurrences of the same direction, label, category and
// amount (domain/forecast.ts's detectRecurringFlows).
test('the forecast covers three months until another length is chosen, and keeps it', async ({
	page
}) => {
	const label = 'E2E FORECAST SUBSCRIPTION';
	const today = new Date();
	const isoDaysAgo = (days: number) => {
		const d = new Date(today);
		d.setUTCDate(d.getUTCDate() - days);
		return d.toISOString().slice(0, 10);
	};

	await page.goto('/');

	for (const daysAgo of [60, 30, 0]) {
		await page.getByRole('button', { name: m.dashboard_manual_entry(), exact: true }).click();
		const dialog = page.getByRole('dialog', { name: m.dashboard_manual_modal_title() });
		await expect(dialog).toBeVisible();

		await dialog.locator('input[name="date"]').fill(isoDaysAgo(daysAgo));
		await dialog.getByLabel(m.dashboard_field_label()).fill(label);
		await dialog.locator('input[name="amount"]').fill('9,99');
		const categoryInput = dialog.getByLabel(m.budgets_field_category());
		await categoryInput.click();
		await categoryInput.pressSequentially(SEEDED_BUDGET_CATEGORY, { delay: 20 });
		await page.getByRole('option', { name: SEEDED_BUDGET_CATEGORY, exact: true }).click();

		await dialog.getByRole('button', { name: m.dashboard_submit_add(), exact: true }).click();
		await expect(dialog).toBeHidden();
	}

	await page.goto('/reports?view=forecast');

	await expect(page.getByRole('region', { name: m.reports_forecast_heading() })).toBeVisible();
	await expect(page.getByText(m.reports_forecast_chart_title(), { exact: true })).toBeVisible();
	const length = (name: string) => page.getByRole('radio', { name, exact: true });
	const months = (count: number) => m.reports_forecast_months_many({ count });
	await expect(length(months(3))).toHaveAttribute('aria-checked', 'true');

	const answered = page.waitForResponse((response) => response.url().includes('__data.json'));
	await length(months(6)).click();
	await answered;
	await page.reload();
	await expect(length(months(6))).toHaveAttribute('aria-checked', 'true');
});
