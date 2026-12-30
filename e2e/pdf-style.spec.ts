// The look of a PDF from the export window to the file, on the built app: the content policy, which
// decides whether a picked logo can be shown at all, is only there (#1722).
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import * as m from '../src/lib/paraglide/messages';
import { pictures } from '../src/lib/testing/pdf';
import { expect, test } from './fixtures';

const LOGO =
	'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="300" height="100" fill="#4c1d95"/></svg>';

const chosen = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
const unfold = (page: Page, block: string) =>
	page.getByRole('button', { name: new RegExp(`^${block} `) }).click();
const saved = (page: Page) => page.getByRole('status').filter({ hasText: m.common_saved() });
/** « Saved » stays on for a moment, so the one of the last change can stand in for this one's. */
async function andSaved(page: Page, change: () => Promise<void>) {
	const answer = page.waitForResponse((response) => response.url().endsWith('/settings/pdf?/save'));
	await change();
	await answer;
}

async function openExport(page: Page) {
	await page.goto('/transactions?from=2026-06-01&to=2026-06-30');
	await page
		.getByRole('link', { name: m.transactions_export_button() })
		.filter({ visible: true })
		.click();
	const dialog = page.getByRole('dialog');
	await dialog.getByText('PDF', { exact: true }).click();
	return dialog;
}

for (const width of [390, 1280]) {
	test(`a logo, a color and a font chosen from the export window are in the file, at ${width}`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await (await openExport(page)).getByRole('link', { name: m.pdf_style_customize() }).click();
		await expect(page).toHaveURL('/settings/pdf');

		await page.getByText(m.pdf_style_face_own(), { exact: true }).first().click();
		await andSaved(page, () =>
			page.locator('input[type=file]').setInputFiles('src/lib/pdf/fonts/serif-text.ttf')
		);
		await expect(page.getByRole('button', { name: m.pdf_style_font_replace() })).toBeVisible();

		await unfold(page, m.pdf_style_color());
		await andSaved(page, () =>
			page
				.locator('label')
				.filter({ has: chosen(page, m.pdf_style_color_violet()) })
				.click()
		);
		await unfold(page, m.pdf_style_logo());
		await page.getByText(m.pdf_style_logo_own(), { exact: true }).click();
		await andSaved(page, () =>
			page.locator('input[type=file]').setInputFiles({
				name: 'logo.svg',
				mimeType: 'image/svg+xml',
				buffer: Buffer.from(LOGO)
			})
		);
		await expect(page.getByRole('button', { name: m.pdf_style_logo_replace() })).toBeVisible();
		await expect(saved(page)).toBeAttached();
		await page.reload();
		await expect(chosen(page, m.pdf_style_face_own()).first()).toBeChecked();
		await unfold(page, m.pdf_style_color());
		await expect(chosen(page, m.pdf_style_color_violet())).toBeChecked();
		await unfold(page, m.pdf_style_logo());
		await expect(chosen(page, m.pdf_style_logo_own())).toBeChecked();

		const dialog = await openExport(page);
		const saving = page.waitForEvent('download');
		await dialog.getByRole('button', { name: m.transactions_export_button() }).click();
		const file = await readFile(await (await saving).path());
		expect(await pictures(file)).toHaveLength(1);
		expect(file.includes('MemberFont-Bold') || file.includes('MemberFont-Regular')).toBe(true);

		await page.goto('/settings/pdf');
		await page.getByRole('button', { name: m.pdf_style_reset() }).click();
		await expect(saved(page)).toBeAttached();
		await page.reload();
		await unfold(page, m.pdf_style_color());
		await expect(chosen(page, m.pdf_style_color_lime())).toBeChecked();
	});
}
