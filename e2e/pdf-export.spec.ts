// The PDF export on the built app, which no unit test reaches: the fonts are inside the bundle, and
// the file is drawn after the read that carried the member's language (#1722).
import { readFile } from 'node:fs/promises';
import * as m from '../src/lib/paraglide/messages';
import { readPdf } from '../src/lib/testing/pdf';
import { expect, test } from './fixtures';
import { SEEDED_TRANSACTION_LABELS } from './seed';

for (const width of [390, 1280]) {
	test(`the PDF export downloads in French, with the totals of the page, at ${width}`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await page.goto('/transactions?from=2026-06-01&to=2026-06-30');
		await page
			.getByRole('link', { name: m.transactions_export_button() })
			.filter({ visible: true })
			.click();
		const dialog = page.getByRole('dialog');
		await dialog.getByText('PDF', { exact: true }).click();
		const saving = page.waitForEvent('download');
		await dialog.getByRole('button', { name: m.transactions_export_button() }).click();
		const saved = await saving;
		expect(saved.suggestedFilename()).toMatch(/^budgetpilot-transactions-\d{4}-\d\d-\d\d\.pdf$/);
		const { language, text, tables } = await readPdf(await readFile(await saved.path()));
		await expect(dialog).toBeHidden();
		expect(language).toBe('fr');
		const seeded = tables.at(-1)?.find((line) => line[1] === SEEDED_TRANSACTION_LABELS[0]);
		expect([seeded?.[0], seeded?.at(-1)]).toEqual(['05/06/2026', '-42,90 €']);

		const spent = text[text.indexOf(`P ${m.transactions_totals_expense_label()}`) + 1].slice(2);
		// The page's card writes the expenses without a sign: their label and colour say it (#1877).
		const shown = await page.getByTestId('filtered-totals').locator('dd').last().innerText();
		expect(`-${shown.replace(/\s+/g, ' ')}`).toBe(spent);
	});
}
