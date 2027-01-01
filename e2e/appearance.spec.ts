import type { Locator } from '@playwright/test';
import { expect, test } from './fixtures';
import { E2E_BASE_URL } from './config';
import { contrastRatio, relativeLuminance } from './color-contrast';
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

// #1462. The theme rides on its own cookie the same way. What only a running server shows: the
// first paint of a full load is already dark, « System » follows the operating system, and the
// muted text keeps WCAG 2.2 AA contrast on the dark surface.
test('choosing dark paints the next page dark from its first paint', async ({ page }) => {
	await page.goto('/settings');
	const html = page.locator('html');
	await expect(html).toHaveAttribute('data-theme', 'system');

	const theme = page.getByRole('group', { name: m.settings_theme_label() });
	await theme.locator('label').filter({ hasText: m.settings_theme_dark() }).click();
	await expect(html).toHaveAttribute('data-theme', 'dark');

	try {
		await page.goto('/budgets');
		await expect(html).toHaveAttribute('data-theme', 'dark');
		const body = page.locator('body');
		const ground = await paint(body, 'backgroundColor');
		expect(relativeLuminance(ground as [number, number, number])).toBeLessThan(0.02);

		// Muted text on a card is the weakest text pair the chrome paints.
		// A secondary button is bg-white too (#1522 put one in the header), so take a white surface
		// that holds muted text.
		const card = page
			.locator('main .bg-white:visible')
			.filter({ has: page.locator('.text-zinc-500:visible') })
			.first();
		await expect(card).toBeVisible();
		const surface = (await paint(card, 'backgroundColor')) as [number, number, number];
		const muted = (await paint(card.locator('.text-zinc-500:visible').first(), 'color')) as [
			number,
			number,
			number
		];
		expect(contrastRatio(muted, surface)).toBeGreaterThanOrEqual(4.5);

		// The primary keeps its lime and its dark label: 9.88:1, not a white label (1.51:1).
		const primary = page.getByRole('button', { name: m.budgets_new() }).first();
		expect(await paint(primary, 'backgroundColor')).toEqual(LIME);
		expect(await paint(primary, 'color')).toEqual([39, 39, 42]);
	} finally {
		// e2e shares one browser state per test, but leave the next spec the default anyway.
		await page.goto('/settings');
		await theme.locator('label').filter({ hasText: m.settings_theme_system() }).click();
		await expect(html).toHaveAttribute('data-theme', 'system');
	}
});

test('System follows the operating system, and Light overrides it', async ({ page, context }) => {
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.goto('/budgets');
	const body = page.locator('body');
	expect(
		relativeLuminance((await paint(body, 'backgroundColor')) as [number, number, number])
	).toBeLessThan(0.02);

	await page.emulateMedia({ colorScheme: 'light' });
	expect(
		relativeLuminance((await paint(body, 'backgroundColor')) as [number, number, number])
	).toBeGreaterThan(0.9);

	await page.emulateMedia({ colorScheme: 'dark' });
	await context.addCookies([{ name: 'bp-theme', value: 'light', url: E2E_BASE_URL }]);
	await page.goto('/budgets');
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	expect(
		relativeLuminance((await paint(body, 'backgroundColor')) as [number, number, number])
	).toBeGreaterThan(0.9);
});

test('a forged theme cookie is ignored', async ({ page, context }) => {
	await context.addCookies([{ name: 'bp-theme', value: '"><b>x', url: E2E_BASE_URL }]);
	await page.goto('/budgets');
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
});

// #2052. The colours of money: every figure follows them, from the first paint of any page, and an
// error stays red.
for (const { kind, legend, standard, other, role } of [
	{
		kind: 'gain',
		legend: m.settings_gain_color_label,
		standard: ['green', m.settings_gain_color_green],
		other: ['blue', m.settings_gain_color_blue],
		role: 'text-positive'
	},
	{
		kind: 'expense',
		legend: m.settings_expense_color_label,
		standard: ['red', m.settings_expense_color_red],
		other: ['plum', m.settings_expense_color_plum],
		role: 'text-expense'
	}
] as const)
	test(`choosing ${other[0]} repaints every ${kind}, here and on the next page`, async ({
		page
	}) => {
		await page.goto('/settings');
		const html = page.locator('html');
		await expect(html).toHaveAttribute(`data-${kind}`, standard[0]);

		const group = page.getByRole('group', { name: legend() });
		const sample = group.locator('label', { hasText: other[1]() }).locator('span').first();
		const chosen = await paint(sample, 'color');
		try {
			await group.locator('label').filter({ hasText: other[1]() }).click();
			await expect(html).toHaveAttribute(`data-${kind}`, other[0]);

			await page.goto('/reports');
			await expect(html).toHaveAttribute(`data-${kind}`, other[0]);
			const painted = await page.evaluate((name) => {
				const probe = document.body.appendChild(document.createElement('i'));
				probe.className = name;
				const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
				ctx.fillStyle = getComputedStyle(probe).color;
				ctx.fillRect(0, 0, 1, 1);
				return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
			}, role);
			expect(painted).toEqual(chosen);
		} finally {
			await page.goto('/settings');
			await group.locator('label').filter({ hasText: standard[1]() }).click();
			await expect(html).toHaveAttribute(`data-${kind}`, standard[0]);
		}
	});

// #2052. A colour of the member's own: typed once, painted here at once and from the first paint after.
test('a custom colour repaints the expenses, and stays readable', async ({ page }) => {
	await page.goto('/settings');
	const html = page.locator('html');
	const group = page.getByRole('group', { name: m.settings_expense_color_label() });
	try {
		await group.locator('label').filter({ hasText: m.settings_money_color_custom() }).click();
		await expect(html).toHaveAttribute('data-expense', 'custom');
		const code = group.getByRole('textbox', { name: m.color_picker_code() });
		const saved = page.waitForResponse((r) => r.url().includes('setExpenseColor'));
		// The palest yellow there is: unreadable as it stands on a white card.
		await code.fill('#ffff99');
		await code.press('Enter');
		await saved;
		await expect(html).toHaveAttribute('style', /--expense: ?#ffff99/);

		const next = await page.request.get('/reports');
		expect(await next.text()).toMatch(/data-expense="custom"\s+style="--expense:#ffff99"/);
		await page.goto('/reports');
		const lightness = await page.evaluate(() => {
			const probe = document.body.appendChild(document.createElement('i'));
			probe.className = 'text-expense';
			return Number(getComputedStyle(probe).color.match(/oklch\(([\d.]+)/)?.[1]);
		});
		expect(lightness).toBeCloseTo(0.48, 2);
	} finally {
		await page.goto('/settings');
		await group.locator('label').filter({ hasText: m.settings_expense_color_red() }).click();
		await expect(html).toHaveAttribute('data-expense', 'red');
	}
});
