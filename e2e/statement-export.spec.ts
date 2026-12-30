// The OFX, QIF and JSON exports on the built app: the folded formats, the file each one gives, and the
// choice found again next time (#1723, #1725).
import { readFile } from 'node:fs/promises';
import * as m from '../src/lib/paraglide/messages';
import { expect, test } from './fixtures';
import { SEEDED_TRANSACTION_LABELS } from './seed';

const EXPECTED = {
	ofx: [`<NAME>${SEEDED_TRANSACTION_LABELS[0]}</NAME>`, '<TRNAMT>-42.90</TRNAMT>'],
	qif: ['!Type:Bank', 'D05/06/2026', 'T-42.90', `P${SEEDED_TRANSACTION_LABELS[0]}`],
	json: ['"date":"2026-06-05"', `"label":"${SEEDED_TRANSACTION_LABELS[0]}"`, '"amount":"-42.90"']
};

for (const width of [390, 1280]) {
	test(`the OFX, QIF and JSON exports download at ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await page.goto(`/transactions?q=${encodeURIComponent(SEEDED_TRANSACTION_LABELS[0])}`);
		const dialog = page.locator('[role="dialog"]:visible');
		const more = dialog.getByRole('button', { name: m.export_formats_more() });

		for (const format of ['ofx', 'qif', 'json'] as const) {
			await page
				.getByRole('link', { name: m.transactions_export_button() })
				.filter({ visible: true })
				.click();
			// Folded the first time, then opened by itself on the format chosen last.
			await expect(more).toHaveAttribute('aria-expanded', format === 'ofx' ? 'false' : 'true');
			if (format === 'ofx') await more.click();
			await dialog.locator('label', { hasText: format.toUpperCase() }).click();
			const saving = page.waitForEvent('download');
			await dialog.getByRole('button', { name: m.transactions_export_button() }).click();
			const saved = await saving;
			expect(saved.suggestedFilename()).toMatch(
				new RegExp(`^budgetpilot-transactions-\\d{4}-\\d\\d-\\d\\d\\.${format}$`)
			);
			const text = await readFile(await saved.path(), 'utf8');
			for (const part of EXPECTED[format]) expect(text).toContain(part);
			await expect(dialog).toBeHidden();
		}
	});
}
