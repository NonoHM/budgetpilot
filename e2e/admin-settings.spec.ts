import { expect, test } from './fixtures';
import { E2E_BOOTSTRAP_ADMIN_EMAIL, E2E_BOOTSTRAP_ADMIN_PASSWORD } from './seed';
import * as m from '../src/lib/paraglide/messages';

/**
 * The settings of /admin (#1737), one page per category (#1878), as an administrator meets them: the first change asks for the
 * password, the next everyday one does not, and one that decides who gets in always does. What only
 * the built app shows is that a value survives the reload and that nothing overflows at 390.
 *
 * Ends with every value back at its default: the suite shares one server and one database.
 */
const list = (page: import('@playwright/test').Page, label: string) =>
	page.getByRole('combobox', { name: new RegExp(`^${label},`) });
/** A page of the list, whose line on a phone also says what is in force. */
const open = (page: import('@playwright/test').Page, category: string) =>
	page.getByRole('link', { name: new RegExp(`^${category}`) }).click();

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 }
]) {
	test.describe(`admin settings at ${viewport.width}`, () => {
		test.use({ storageState: { cookies: [], origins: [] }, viewport });

		test('confirms once, saves, keeps the value, and asks again for who gets in', async ({
			page
		}) => {
			await page.goto('/login');
			await page.getByLabel(m.login_email_label()).fill(E2E_BOOTSTRAP_ADMIN_EMAIL);
			await page
				.getByRole('textbox', { name: m.login_password_label(), exact: false })
				.fill(E2E_BOOTSTRAP_ADMIN_PASSWORD);
			await page.getByRole('button', { name: m.login_submit() }).click();
			await expect(page).not.toHaveURL(/\/login/);

			await page.goto('/admin');
			await page.getByRole('link', { name: m.admin_view_settings(), exact: true }).click();
			// One title is read out, though the page holds another for the other width (#1990).
			const titles = page.getByRole('heading', { level: 1 });
			await expect(titles).toHaveCount(1);
			await open(page, m.admin_settings_group_alerts());
			await expect(titles).toHaveCount(1);
			const ntfy = page.getByRole('switch', { name: 'ntfy', exact: true });
			await expect(ntfy).toBeVisible();
			await page.waitForLoadState('networkidle');
			const before = await ntfy.getAttribute('aria-checked');
			const saved = page.getByRole('status').filter({ hasText: m.common_saved() });

			await ntfy.click();
			const dialog = page.getByRole('dialog');
			await dialog.locator('input[type="password"]').fill(E2E_BOOTSTRAP_ADMIN_PASSWORD);
			await dialog.getByRole('button', { name: m.admin_settings_apply() }).click();
			await expect(dialog).toBeHidden();
			await expect(saved).toHaveCount(1);
			await page.reload();
			await expect(ntfy).not.toHaveAttribute('aria-checked', before!);

			await page.waitForLoadState('networkidle');
			await ntfy.click();
			await expect(saved).toHaveCount(1);
			await expect(dialog).toBeHidden();
			await page.reload();
			await expect(ntfy).toHaveAttribute('aria-checked', before!);

			await page.waitForLoadState('networkidle');
			// Another page is one press away at 1280, and through the list at 390.
			if (viewport.width < 1024)
				await page.getByRole('link', { name: m.admin_view_settings(), exact: true }).click();
			await open(page, m.admin_settings_group_signup());
			await list(page, m.admin_settings_registration()).click();
			await page.getByRole('option', { name: m.admin_settings_registration_open() }).click();
			await expect(dialog.getByText(m.admin_settings_outcome_anyone())).toBeVisible();
			await expect(dialog.locator('input[type="password"]')).toBeVisible();
			await dialog.getByRole('button', { name: m.common_cancel() }).click();
			await expect(list(page, m.admin_settings_registration())).toContainText(
				m.admin_settings_registration_invited()
			);

			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(overflow).toBe(0);
		});

		test('opens from its address, the old one included, down to one folded setting', async ({
			page
		}) => {
			await page.goto('/login');
			await page.getByLabel(m.login_email_label()).fill(E2E_BOOTSTRAP_ADMIN_EMAIL);
			await page
				.getByRole('textbox', { name: m.login_password_label(), exact: false })
				.fill(E2E_BOOTSTRAP_ADMIN_PASSWORD);
			await page.getByRole('button', { name: m.login_submit() }).click();
			await expect(page).not.toHaveURL(/\/login/);

			await page.goto('/admin?view=settings');
			await expect(page).toHaveURL('/admin/settings');
			await page.goto('/admin/settings/api#setting-BP_API_CONCURRENT_REQUESTS');
			await expect(list(page, m.admin_settings_api_concurrent())).toBeInViewport();
			expect((await page.goto('/admin/settings/nothing'))?.status()).toBe(404);
		});
	});
}
