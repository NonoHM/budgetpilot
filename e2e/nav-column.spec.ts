import { expect, test } from './fixtures';
import { E2E_BASE_URL } from './config';
import * as m from '../src/lib/paraglide/messages';

// The desktop column collapses to icons. What only a running server shows: the choice rides on a
// cookie, so the first paint of a full load is already collapsed, and it survives the navigations.
test('the collapsed column survives a client navigation, a reload, and expands again', async ({
	page
}) => {
	await page.goto('/');
	const nav = page.getByRole('navigation', { name: m.nav_aria_main() });
	const width = () => nav.evaluate((el) => el.parentElement!.getBoundingClientRect().width);
	expect(await width()).toBe(240);

	// Hovering preloads /budgets with the old cookie: that stale answer must not re-expand it.
	const budgets = nav.getByRole('link', { name: m.nav_budgets() });
	const preloaded = page.waitForResponse((r) => new URL(r.url()).pathname.startsWith('/budgets/'));
	await budgets.hover();
	await preloaded;
	await page.getByRole('button', { name: m.nav_collapse() }).click();
	await expect.poll(width).toBe(64);
	const main = page.locator('#main-content');
	await expect.poll(() => main.evaluate((el) => el.getBoundingClientRect().left)).toBe(64);

	await budgets.click();
	await expect(page).toHaveURL(/\/budgets$/);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(m.nav_budgets());
	// The toggle's name, not the width: a width read here is the animation's first frame, still 64.
	await expect(page.getByRole('button', { name: m.nav_collapse() })).toHaveCount(0);
	await expect.poll(width).toBe(64);

	// The server's own HTML, before any script runs.
	const html = await (await page.request.get('/budgets')).text();
	expect(html).toContain(`aria-label="${m.nav_expand()}"`);
	await page.reload();
	expect(await width()).toBe(64);

	const expand = page.getByRole('button', { name: m.nav_expand() });
	const collapse = page.getByRole('button', { name: m.nav_collapse() });
	// Retried: a key pressed before the reloaded page has hydrated does nothing.
	await expect(async () => {
		await expand.press('Enter', { timeout: 500 });
		await expect(collapse).toBeFocused({ timeout: 1000 });
	}).toPass();
	await expect.poll(width).toBe(240);
	await page.reload();
	expect(await width()).toBe(240);
});

test('a folded group survives a client navigation and a reload', async ({ page }) => {
	await page.goto('/');
	const nav = page.getByRole('navigation', { name: m.nav_aria_main() });
	const heading = nav.getByRole('button', { name: m.nav_group_organize() });
	const rules = nav.getByRole('link', { name: m.nav_rules() });
	await expect(rules).toBeVisible();
	await expect(async () => {
		await heading.click({ timeout: 500 });
		await expect(heading).toHaveAttribute('aria-expanded', 'false', { timeout: 1000 });
	}).toPass();
	await expect(rules).toHaveCount(0);

	await nav.getByRole('link', { name: m.nav_budgets() }).click();
	await expect(page).toHaveURL(/\/budgets$/);
	await expect(rules).toHaveCount(0);

	// The server's own HTML, before any script runs: no group folding under the reader's eyes.
	const html = await (await page.request.get('/budgets')).text();
	expect(html).toMatch(
		new RegExp(`aria-expanded="false"[^>]*><span[^>]*>${m.nav_group_organize()}<`)
	);
	await page.reload();
	await expect(heading).toHaveAttribute('aria-expanded', 'false');
});

test('a forged column cookie is ignored', async ({ page, context }) => {
	await context.addCookies([{ name: 'bp-nav', value: '"><b>x', url: E2E_BASE_URL }]);
	await page.goto('/');
	await expect(page.getByRole('button', { name: m.nav_collapse() })).toBeVisible();
});

// A touch screen never hovers: the symbol alone would hide what the button does.
test.describe('on a touch screen wide enough for the column', () => {
	test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
	test('the toggle shows its icon, not the symbol', async ({ page }) => {
		await page.goto('/');
		expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
		const toggle = page.getByRole('button', { name: m.nav_collapse() });
		await expect(toggle.locator('[data-icon="sidebar-close"]')).toBeVisible();
		await expect(toggle.locator('img:visible')).toHaveCount(0);
		await expect(async () => {
			await toggle.tap({ timeout: 500 });
			await expect(page.getByRole('button', { name: m.nav_expand() })).toBeVisible({
				timeout: 1000
			});
		}).toPass();
	});
});
