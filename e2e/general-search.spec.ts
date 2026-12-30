// The general search (#1875) on the built app: the window, the two endpoints and the pages it leads
// to only meet here.
import type { Page } from '@playwright/test';
import { E2E_BASE_URL } from './config';
import { expect, test } from './fixtures';
import { SEEDED_TRANSACTION_LABELS } from './seed';
import * as m from '../src/lib/paraglide/messages';

const [LABEL, OTHER_LABEL] = SEEDED_TRANSACTION_LABELS;
const dialog = (page: Page) => page.getByRole('dialog', { name: m.search_label() });
const field = (page: Page) => dialog(page).getByRole('combobox');

async function search(page: Page, query: string): Promise<void> {
	// Retried: a press before the page has hydrated does nothing.
	await expect(async () => {
		await page
			.getByRole('button', { name: m.search_label() })
			.filter({ visible: true })
			.click({ timeout: 500 });
		await expect(field(page)).toBeFocused({ timeout: 1000 });
	}).toPass();
	await page.keyboard.type(query);
}

for (const width of [390, 1280]) {
	test.describe(`at ${width}`, () => {
		test.use({ viewport: { width, height: 800 } });

		test('opens a transaction by its label, its details shown', async ({ page }) => {
			await page.goto('/');
			await search(page, 'carref');
			await dialog(page).getByRole('option', { name: LABEL }).first().click();
			await expect(page).toHaveURL(/\/transactions\?q=carref&selected=/);
			await expect(dialog(page)).toHaveCount(0);
			await expect(
				page
					.locator('#main-content')
					.getByText(LABEL, { exact: true })
					.filter({ visible: true })
					.first()
			).toBeVisible();
		});

		test('opens Transactions filtered on what a phrase says', async ({ page }) => {
			await page.goto('/');
			await search(page, 'courses juin 2026');
			const line = dialog(page)
				.getByRole('group', { name: m.search_phrase_title() })
				.getByRole('option');
			await expect(line).toHaveCount(1);
			await expect(dialog(page).getByRole('option', { name: LABEL }).first()).toBeVisible();
			await page.keyboard.press('Enter');
			await expect(page).toHaveURL(
				'/transactions?category=Alimentation&from=2026-06-01&to=2026-06-30'
			);
			const list = page.locator('#main-content');
			const shown = (label: string) =>
				list.getByText(label, { exact: true }).filter({ visible: true });
			await expect(shown(LABEL).first()).toBeVisible();
			await expect(shown(OTHER_LABEL)).toHaveCount(0);
		});

		test('leads to the very block of a setting, from another tab of Settings', async ({ page }) => {
			await page.goto('/settings');
			await search(page, 'mdp');
			await expect(dialog(page).getByRole('option')).toHaveCount(1);
			await page.keyboard.press('Enter');
			await expect(page).toHaveURL('/settings?view=account#password');
			await expect(page.locator('#password')).toBeInViewport();

			await search(page, 'effacer');
			await page.keyboard.press('Enter');
			await expect(page).toHaveURL('/settings?view=account#delete-account');
			await expect(page.locator('#delete-account')).toBeInViewport();
		});
	});
}

test('Ctrl+K opens it, « See all » lists the same rows, and the next opening remembers a page', async ({
	page
}) => {
	await page.goto('/');
	await expect(async () => {
		await page.keyboard.press('Control+k');
		await expect(field(page)).toBeFocused({ timeout: 1000 });
	}).toPass();
	await page.keyboard.type('carref');
	await dialog(page).getByRole('option', { name: m.search_see_all() }).click();
	await expect(page).toHaveURL('/transactions?q=carref');

	await page.keyboard.press('Control+k');
	await page.keyboard.type(m.nav_reports());
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL('/reports');
	await page.keyboard.press('Control+k');
	const recent = dialog(page).getByRole('group', { name: m.search_recent() });
	await expect(recent.getByRole('option')).toHaveText([m.nav_reports()]);
});

test('hides the amounts it lists when the member hides them', async ({ page, context }) => {
	await context.addCookies([{ name: 'bp-amounts', value: 'hidden', url: E2E_BASE_URL }]);
	await page.goto('/');
	await search(page, 'carref');
	const row = dialog(page).getByRole('option', { name: LABEL }).first();
	await expect(row).toContainText('●●●●');
	await expect(row).not.toContainText('€');
});
