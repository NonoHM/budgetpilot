import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

// Smoke test #1: proves the storageState fixture actually authenticates every spec — no manual
// login here, the session comes from e2e/.auth/user.json (written by global-setup.ts).
test('authenticated session lands on the dashboard, not /login', async ({ page }) => {
	await page.goto('/');

	await expect(page).not.toHaveURL(/\/login/);
	await expect(page.getByRole('heading', { name: m.nav_dashboard(), level: 1 })).toBeVisible();
});

// #1670: the figures stay in place while another period loads, so they can move to the new values.
// Separates one card that outlives the navigation from a second card drawn after it.
test('the balance card stays on screen while another period loads', async ({ page }) => {
	await page.goto('/');
	const hero = page.locator('[data-hero]');
	await hero.evaluate((element) => element.setAttribute('data-kept', ''));

	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	let intercepted = 0;
	await page.route(
		(url) => url.pathname === '/__data.json',
		async (route) => {
			intercepted++;
			await held;
			await route.continue();
		}
	);
	await page
		.getByRole('button', { name: /Période/ })
		.first()
		.click();
	const dialog = page.getByRole('dialog');
	await dialog
		.getByRole('button', { name: m.transactions_period_preset_last_month(), exact: true })
		.click();
	await dialog.getByRole('button', { name: m.transactions_period_apply(), exact: true }).click();

	await expect(page.getByRole('status', { name: m.dashboard_loading_aria() })).toBeVisible();
	await expect(page.locator('[data-hero][data-kept]')).toHaveAttribute('aria-busy', 'true');
	release();
	await expect(page).toHaveURL(/period=/);
	await expect(page.locator('[data-hero][data-kept]')).toHaveAttribute('aria-busy', 'false');
	expect(intercepted).toBeGreaterThan(0);
});
