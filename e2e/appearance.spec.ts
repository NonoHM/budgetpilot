import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures';
import { E2E_BASE_URL } from './config';
import * as m from '../src/lib/paraglide/messages';

// #1237. Settings > Appearance moves every primary action. The look rides on a per-browser cookie
// that the server writes into <html data-primary> before the first paint, so a full load of another
// page must already have it: that is the part only a running server can show.

const INK = [9, 9, 11];
const LIME = [163, 230, 53];
const WHITE = [255, 255, 255];

/** The painted sRGB of a computed colour, read through a canvas so oklch and hex compare alike. */
async function paint(locator: Locator, property: 'backgroundColor' | 'color'): Promise<number[]> {
	return locator.evaluate((element, prop) => {
		const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
		ctx.fillStyle = getComputedStyle(element)[prop];
		ctx.fillRect(0, 0, 1, 1);
		return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
	}, property);
}

test('choosing classic repaints this page at once and the next page from its first paint', async ({
	page
}) => {
	await page.goto('/settings');
	const html = page.locator('html');
	await expect(html).toHaveAttribute('data-primary', 'lime');

	const look = page.getByRole('group', { name: m.settings_primary_look_label() });
	await look.locator('label').filter({ hasText: m.settings_primary_look_classic() }).click();
	await expect(html).toHaveAttribute('data-primary', 'classic');
	await expect(look.getByRole('radio', { name: m.settings_primary_look_classic() })).toBeChecked();

	// A full load, never a client navigation: the attribute must come from the server.
	await page.goto('/budgets');
	await expect(html).toHaveAttribute('data-primary', 'classic');
	const primary = page.getByRole('button', { name: m.budgets_new() }).first();
	await expect(primary).toBeVisible();
	expect(await paint(primary, 'backgroundColor')).toEqual(INK);
	expect(await paint(primary, 'color')).toEqual(WHITE);

	await page.goto('/settings');
	await look.locator('label').filter({ hasText: m.settings_primary_look_lime() }).click();
	await expect(html).toHaveAttribute('data-primary', 'lime');
	await page.goto('/budgets');
	await expect(primary).toBeVisible();
	expect(await paint(primary, 'backgroundColor')).toEqual(LIME);
});

test('a forged look cookie is ignored and the page keeps the lime', async ({ page, context }) => {
	await context.addCookies([{ name: 'bp-primary', value: '"><b>x', url: E2E_BASE_URL }]);
	const response = await page.goto('/budgets');

	// The document depends on the cookie, so a cache in front of the app must key on it.
	expect(response?.headers()['vary']).toMatch(/\bCookie\b/);

	await expect(page.locator('html')).toHaveAttribute('data-primary', 'lime');
	const primary = page.getByRole('button', { name: m.budgets_new() }).first();
	await expect(primary).toBeVisible();
	expect(await paint(primary, 'backgroundColor')).toEqual(LIME);
});
