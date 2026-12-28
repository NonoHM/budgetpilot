import { readFile } from 'node:fs/promises';
import * as m from '../src/lib/paraglide/messages';
import { expect, test } from './fixtures';

/**
 * #1720. What only the running app shows: the browser saves the file, byte for byte the one the
 * address serves, and the page is still there afterwards.
 */
for (const [door, address, rows] of [
	['the arrow of Transactions', '/transactions?type=expense', '?type=expense'],
	['Settings', '/settings?view=data', '']
] as const) {
	test(`exports from ${door} and stays on the page`, async ({ page }) => {
		await page.goto(address);
		await page.getByRole('link', { name: m.transactions_export_button(), exact: true }).click();
		const dialog = page.getByRole('dialog', { name: m.transactions_export_button() });
		if (!rows) {
			await dialog
				.getByRole('combobox', { name: m.transactions_filter_dimension_period() })
				.click();
			await page.getByRole('option', { name: m.reports_period_all_time() }).click();
		}
		await dialog.getByText(m.export_format_csv_hint()).click();

		const saved = page.waitForEvent('download');
		await dialog.getByRole('button', { name: m.transactions_export_button() }).click();
		const file = await saved;
		await expect(dialog).toBeHidden();

		const served = await page.request.get(`/transactions/export${rows}`);
		expect(file.suggestedFilename()).toMatch(/^budgetpilot-transactions-\d{4}-\d{2}-\d{2}\.csv$/);
		expect(await readFile(await file.path())).toEqual(await served.body());
		expect(new URL(page.url()).pathname).toBe(address.split('?')[0]);
	});
}
