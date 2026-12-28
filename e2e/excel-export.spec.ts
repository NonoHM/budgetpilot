// The Excel export on the built app, which no unit test reaches: the file is written after the
// request that carried the member's language, streamed through the adapter, and refused by the
// import screen it would otherwise double the transactions of (#1721).
import { readSheet } from 'read-excel-file/node';
import { EXCEL_EXPORT_HEADERS } from '../src/lib/domain/excelExport';
import * as m from '../src/lib/paraglide/messages';
import { expect, test } from './fixtures';
import { SEEDED_BUDGET_CATEGORY, SEEDED_TRANSACTION_LABELS } from './seed';

for (const width of [390, 1280]) {
	test(`the Excel export downloads in French and is refused by the import at ${width}`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const response = await page.request.get('/transactions/export?format=xlsx');
		expect(response.status()).toBe(200);
		expect(response.headers()['content-disposition']).toMatch(
			/^attachment; filename="budgetpilot-transactions-\d{4}-\d\d-\d\d\.xlsx"$/
		);
		const file = await response.body();
		const [titles, ...lines] = await readSheet(file);
		expect(titles).toEqual(EXCEL_EXPORT_HEADERS.fr);
		const seeded = lines.find((line) => line[1] === SEEDED_TRANSACTION_LABELS[0]);
		expect(seeded?.slice(0, 5)).toEqual([
			new Date('2026-06-05'),
			SEEDED_TRANSACTION_LABELS[0],
			SEEDED_BUDGET_CATEGORY,
			-42.9,
			'EUR'
		]);

		await page.goto('/import');
		// The page draws its form twice; only one is visible at a time.
		const form = page.locator('form[method="POST"]:visible').first();
		await form.locator('input[name="csvFile"]').setInputFiles({
			name: 'budgetpilot-transactions.xlsx',
			mimeType: response.headers()['content-type'],
			buffer: file
		});
		await form.getByRole('button', { name: m.import_submit() }).click();
		await expect(
			page.getByText(m.import_error_excel_export()).filter({ visible: true })
		).toBeInViewport();
	});
}
