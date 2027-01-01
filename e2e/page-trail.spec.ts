// The way back of a page opened from another screen, on the built app: the browser's history and
// SvelteKit's router only meet there (#1849).
import type { Page } from '@playwright/test';
import * as m from '../src/lib/paraglide/messages';
import { expect, test } from './fixtures';

const LIST = '/transactions?from=2026-06-01&to=2026-06-30';
const link = (page: Page, name: string) =>
	page.locator('#main-content').getByRole('link', { name, exact: true }).filter({ visible: true });
const trail = (page: Page) =>
	page.getByRole('navigation', { name: m.page_trail_aria() }).filter({ visible: true });

async function customizeFrom(page: Page, address: string) {
	await page.goto(address);
	await page
		.locator('#main-content')
		.getByRole('link', { name: m.transactions_export_button() })
		.filter({ visible: true })
		.click();
	// From Settings the window opens on this year, which holds no row unless another spec left one,
	// and an empty period offers no format.
	if (address !== LIST) {
		await page
			.getByRole('dialog')
			.getByRole('combobox', { name: m.transactions_filter_dimension_period() })
			.click();
		await page.getByRole('option', { name: m.reports_period_all_time() }).click();
	}
	await page.getByRole('dialog').getByText('PDF', { exact: true }).click();
	await page.getByRole('dialog').getByRole('link', { name: m.pdf_style_customize() }).click();
	await expect(page).toHaveURL('/settings/pdf');
}

for (const width of [390, 1280]) {
	test.describe(`at ${width}`, () => {
		test.use({ viewport: { width, height: 900 } });

		for (const address of [LIST, '/settings?view=data']) {
			test(`the PDF style opened from the export window of ${address} leads back to it`, async ({
				page
			}) => {
				await customizeFrom(page, address);
				await expect(trail(page)).toHaveCount(0);
				// The way back outlives a reload.
				await page.reload();
				await link(page, m.page_trail_export()).click();

				await expect(page).toHaveURL(address);
				const dialog = page.getByRole('dialog');
				await expect(dialog.getByRole('radio', { name: 'PDF' })).toBeChecked();
				await dialog.press('Escape');
				await expect(dialog).toBeHidden();
				await page.reload();
				await expect(page.getByRole('dialog').filter({ visible: true })).toHaveCount(0);
			});
		}

		test('the browser button does the same', async ({ page }) => {
			await customizeFrom(page, LIST);
			await page.goBack();
			await expect(page).toHaveURL(LIST);
			await expect(page.getByRole('dialog').getByRole('radio', { name: 'PDF' })).toBeChecked();
		});

		test('opened from Settings, it leads back to where the member was', async ({ page }) => {
			await page.goto('/settings?view=data');
			const open = page.locator('a[href="/settings/pdf"]');
			await open.scrollIntoViewIfNeeded();
			const scroll = await page.evaluate(() => scrollY);
			const visits = await page.evaluate(() => history.length);
			await open.click();
			await expect(page).toHaveURL('/settings/pdf');
			if (width === 1280) {
				await expect(trail(page)).toBeVisible();
				await link(page, m.settings_view_data()).click();
			} else await link(page, m.account_menu_settings()).click();
			await expect(page).toHaveURL('/settings?view=data');
			await expect.poll(() => page.evaluate(() => scrollY)).toBe(scroll);
			// Gone back, not added to: the browser's Back does not lead to the page just left.
			expect(await page.evaluate(() => history.length)).toBe(visits + 1);
		});

		test('opened by its address, it leads to its parent', async ({ page }) => {
			await page.goto('/reports');
			await page.goto('/settings/pdf');
			await link(page, width === 1280 ? m.settings_view_data() : m.account_menu_settings()).click();
			await expect(page).toHaveURL('/settings?view=data');
		});

		test('the settings of the alerts lead back to the alerts', async ({ page }) => {
			await page.goto('/alerts');
			await page.locator('a[href="/settings/alerts"]').filter({ visible: true }).click();
			await expect(page).toHaveURL('/settings/alerts');
			await link(page, m.nav_alerts()).click();
			await expect(page).toHaveURL('/alerts');
		});
	});
}

test('with a change not saved, the question asked is in front of the export window', async ({
	page
}) => {
	await page.goto(LIST);
	await page.locator('[data-testid^="tx-row-"] a').filter({ visible: true }).first().click();
	const tags = page.locator('form[action*="/saveTags"]').filter({ visible: true });
	await tags.getByRole('combobox').click();
	await page.keyboard.type('E2E TRAIL PENDING');
	await page.getByRole('option').filter({ hasText: 'E2E TRAIL PENDING' }).first().click();
	await page
		.locator('#main-content')
		.getByRole('link', { name: m.transactions_export_button() })
		.filter({ visible: true })
		.click();
	await page.getByRole('dialog').getByText('PDF', { exact: true }).click();
	await page.getByRole('link', { name: m.pdf_style_customize() }).click();
	await page
		.getByRole('button', { name: m.transactions_unsaved_discard() })
		.click({ timeout: 5000 });
	await expect(page).toHaveURL('/settings/pdf');
	await link(page, m.page_trail_export()).click();
	await expect(page.getByRole('dialog').getByRole('radio', { name: 'PDF' })).toBeChecked();
});
