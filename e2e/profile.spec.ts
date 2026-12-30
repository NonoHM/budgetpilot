import { expect, test } from './fixtures';
import { openSqlite } from './support/sqlite';
import { E2E_USER_EMAIL } from './seed';
import * as m from '../src/lib/paraglide/messages';

/** #1905: a member types their name in the settings, and the column says it at once and from then on. */
test.afterEach(() => {
	const db = openSqlite('e2e/.data/test.db');
	db.prepare(
		'UPDATE User SET firstName = NULL, lastName = NULL, birthDate = NULL WHERE email = ?'
	).run(E2E_USER_EMAIL);
	db.close();
});

test('a name takes the place of the email, and an empty form gives it back', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	const menu = page
		.getByRole('button', { name: m.account_menu_trigger_aria() })
		.locator('visible=true');
	const account = menu.locator('xpath=..');
	const save = async (first: string, last: string, birth: string) => {
		await page.getByRole('button', { name: m.profile_edit() }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox', { name: m.profile_first_name() }).fill(first);
		await dialog.getByRole('textbox', { name: m.profile_last_name(), exact: true }).fill(last);
		await dialog.getByRole('textbox', { name: m.profile_birth_date() }).fill(birth);
		await dialog.getByRole('button', { name: m.common_save() }).click();
		await expect(dialog).toHaveCount(0);
	};

	// The address the search leads to.
	await page.goto('/settings?view=account#profile');
	await expect(account).toContainText(E2E_USER_EMAIL);
	await save('Paul', 'Mercier', '12/03/1985');
	await expect(account).toContainText('Paul Mercier');
	await expect(account).not.toContainText(E2E_USER_EMAIL);
	await expect(page.getByRole('main')).toContainText('12 mars 1985');

	await page.goto('/budgets');
	await menu.click();
	await expect(page.getByRole('menu')).toContainText(E2E_USER_EMAIL);

	await page.goto('/settings?view=account');
	await save('', '', '');
	await expect(account).toContainText(E2E_USER_EMAIL);
	await expect(page.getByRole('main')).not.toContainText('1985');
});
