import { request } from '@playwright/test';
import { E2E_API_HEADERS, E2E_BASE_URL } from './config';
import { expect, test } from './fixtures';
import { createTransaction, SEEDED_BUDGET_CATEGORY } from './seed';
import * as m from '../src/lib/paraglide/messages';

/**
 * #1879, against the real build: rows are ticked, filed in one category, and each is given its own
 * former category back. The rows are this spec's own, found by their label.
 */
const LABELS = ['Ticks Alpha', 'Ticks Bravo', 'Ticks Charlie'];
const HOME = 'Logement';

test.beforeAll(async () => {
	// The suite's shared session (playwright.config.ts).
	const context = await request.newContext({
		baseURL: E2E_BASE_URL,
		extraHTTPHeaders: E2E_API_HEADERS
	});
	// A retry runs this again.
	const there = await (await context.get('/transactions?q=Ticks')).text();
	if (!there.includes(LABELS[0]))
		for (const [n, label] of LABELS.entries())
			await createTransaction(context, {
				date: `2026-02-1${n}`,
				label,
				amount: '-10.00',
				category: n === 2 ? HOME : SEEDED_BUDGET_CATEGORY
			});
	await context.dispose();
});

for (const [name, width, height] of [
	['the table', 1280, 600],
	['the cards of a phone', 390, 844]
] as const)
	test(`${name}: rows are ticked, filed at once, and put back`, async ({ page }) => {
		const button = (label: string) =>
			page.getByRole('button', { name: label, exact: true }).filter({ visible: true });
		const bar = page.locator('[data-selection]').filter({ visible: true }).first();
		const inCategory = (category: string) =>
			page
				.locator('tbody tr, [data-testid="mobile-list"] a')
				.filter({ visible: true, hasText: 'Ticks' })
				.filter({ hasText: category });

		await page.setViewportSize({ width, height });
		await page.goto('/transactions?q=Ticks');
		await expect(inCategory(SEEDED_BUDGET_CATEGORY)).toHaveCount(2);
		await expect(inCategory(HOME)).toHaveCount(1);

		await button(m.select_start()).click();
		await expect(bar).toBeFocused();
		await button(m.select_all({ count: 3 })).click();
		await expect(bar).toContainText(m.select_count_many({ count: 3 }));
		await expect(bar).toContainText(/30,00/);

		await bar.evaluate((el) => scrollTo(0, el.getBoundingClientRect().top + scrollY - 20));
		const before = await page.evaluate(() => scrollY);
		expect(before).toBeGreaterThan(0);
		await button(m.select_file()).click();
		const search = page.getByPlaceholder(m.select_category_search());
		await expect(search).toBeVisible();
		// The list of categories once took the page back to its top.
		expect(await page.evaluate(() => scrollY)).toBe(before);
		await search.fill('loisi');
		await search.press('Enter');

		const result = page.getByTestId('filing-result').filter({ visible: true });
		await expect(result).toContainText(m.select_filed_many({ count: 3, category: 'Loisirs' }));
		await expect(inCategory('Loisirs')).toHaveCount(3);
		await expect(button(m.transactions_accepted_undo())).toBeFocused();
		await button(m.transactions_accepted_undo()).click();
		await expect(inCategory(SEEDED_BUDGET_CATEGORY)).toHaveCount(2);
		await expect(inCategory(HOME)).toHaveCount(1);

		// The answer of a tag is above the list, which can be far up.
		await page.setViewportSize({ width, height: 400 });
		await button(m.select_start()).click();
		await button(m.select_all({ count: 3 })).click();
		await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
		await button(m.select_tag()).click();
		await page.getByLabel(m.tags_bulk_name_label()).fill('Ticks tag');
		await page.getByRole('button', { name: m.tags_bulk_confirm_cta() }).click();
		const undo = page.locator('[form="bulk-tag-undo-banner"]').filter({ visible: true });
		await expect(undo).toBeFocused();
		await expect(undo).toBeInViewport();
		await undo.click();
		await expect(undo).toHaveCount(0);

		// A refusal keeps the ticks and the focus, and is brought into view.
		await page.route('**/transactions?/fileSelected', (route) =>
			route.fulfill({
				json: { type: 'failure', status: 400, data: '[{"filingError":1},"Refused here"]' }
			})
		);
		await button(m.select_start()).click();
		await button(m.select_all({ count: 3 })).click();
		await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
		await button(m.select_file()).click();
		await search.fill('loisi');
		await search.press('Enter');
		await expect(page.getByText('Refused here').filter({ visible: true })).toBeInViewport();
		await expect(bar).toBeFocused();
		await expect(bar).toContainText(m.select_count_many({ count: 3 }));
	});

test.describe('without the button', () => {
	test('the mouse takes rows with Ctrl and Shift, and no tab opens', async ({ page, context }) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/transactions?q=Ticks');
		const bar = page.getByTestId('selection-bar');
		const link = (label: string) => page.locator('tbody').getByRole('link', { name: label });
		await link(LABELS[2]).click({ modifiers: ['ControlOrMeta'] });
		await expect(bar).toContainText(m.select_count_one());
		await page.locator('tbody tr', { hasText: LABELS[0] }).click({ modifiers: ['Shift'] });
		await expect(bar).toContainText(m.select_count_many({ count: 3 }));
		expect(await page.evaluate(() => String(getSelection()))).toBe('');
		expect(context.pages()).toHaveLength(1);
		expect(page.url()).not.toContain('selected=');
	});

	test.describe('a finger', () => {
		test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

		test('holds a card, or taps its round', async ({ page }) => {
			await page.goto('/transactions?q=Ticks');
			const bar = page.locator('[data-testid="mobile-list"] [data-selection]');
			const card = (label: string) =>
				page.locator('[data-testid="mobile-list"] [data-pick-row]', { hasText: label });
			await expect(card(LABELS[1])).toBeVisible();
			// In view is not enough: the navigation bar floats over the bottom of the screen.
			await card(LABELS[1]).evaluate((el) => el.scrollIntoView({ block: 'center' }));
			const box = (await card(LABELS[1]).boundingBox())!;
			const touchPoints = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
			const cdp = await page.context().newCDPSession(page);
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
			await expect(bar).toContainText(m.select_count_one());
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			// The release neither unticks it nor opens it.
			await page.waitForTimeout(400);
			await expect(bar).toContainText(m.select_count_one());
			expect(page.url()).not.toContain('selected=');

			await card(LABELS[1]).tap();
			await expect(bar).toHaveCount(0);
			await card(LABELS[0]).locator('[data-pick-spot]').tap();
			await expect(bar).toContainText(m.select_count_one());
			expect(page.url()).not.toContain('selected=');
		});
	});
});
