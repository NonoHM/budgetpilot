import { chromium, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { E2E_BASE_URL } from './config';
import { SHOWS_AMOUNTS, SHOWS_NONE_HERE } from './pages';

/** What holds on every page whatever it is for (#2024). */
const PAGES = [
	...SHOWS_AMOUNTS,
	...SHOWS_NONE_HERE,
	'/settings?view=account',
	'/settings?view=data'
];
const SIGNED_OUT = ['/login', '/register', '/forgot-password', '/reset-password'];

/**
 * Svelte threw the server's HTML away and drew the page again. A build names the warning alone; a tree
 * too far from the server's ends in a DOM error instead.
 */
const REBUILT = /hydration_mismatch|HierarchyRequestError/;

test('no page is thrown away and drawn again when its scripts arrive', async ({
	page,
	context
}) => {
	test.setTimeout(120_000);
	// In English, the seeded French categories bring the offer to rename them on /categories.
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: E2E_BASE_URL }]);
	const rebuilt: string[] = [];
	page.on('console', (message) => {
		if (REBUILT.test(message.text())) rebuilt.push(new URL(page.url()).pathname);
	});

	// The detector first: one of the markers Svelte reads the page by is taken out.
	await page.route('**/alerts', async (route) => {
		const response = await route.fetch();
		const html = await response.text();
		await route.fulfill({ response, body: html.replace('<!--[-->', '') });
	});
	await page.goto('/alerts');
	expect(rebuilt).toEqual(['/alerts']);
	await page.unroute('**/alerts');
	rebuilt.length = 0;

	for (const path of PAGES) await page.goto(path);
	await page.goto('/categories');
	// The offer is on screen, or the page that had the defect was not tested.
	await expect(page.getByRole('status').filter({ has: page.locator('form') })).toBeVisible();
	expect(rebuilt).toEqual([]);
});

const overflow = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * The browser's own text size at twice the default, which is what moves every `rem` and the breakpoints
 * with them. `font-size: 200%` set on <html> would leave the breakpoints where they were and report a
 * layout nobody can reach.
 */
test('text set to twice its size in the browser still fits a phone', async () => {
	test.setTimeout(120_000);
	const browser = await chromium.launch({ args: ['--blink-settings=defaultFontSize=32'] });
	try {
		// English has the offer to rename the categories, French the longer words.
		for (const [paths, storageState, locale] of [
			[PAGES, 'e2e/.auth/user.json', 'fr'],
			[PAGES, 'e2e/.auth/user.json', 'en'],
			[SIGNED_OUT, undefined, 'fr']
		] as const) {
			const context = await browser.newContext({
				baseURL: E2E_BASE_URL,
				viewport: { width: 390, height: 844 },
				storageState
			});
			await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: locale, url: E2E_BASE_URL }]);
			const page = await context.newPage();
			for (const path of paths) {
				await page.goto(path, { waitUntil: 'networkidle' });
				expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(
					'32px'
				);
				expect.soft(await overflow(page), `${path} ${locale}`).toBe(0);
			}
			await context.close();
		}
	} finally {
		await browser.close();
	}
});
