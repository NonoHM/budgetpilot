import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

// #1460: a price in a currency the ECB gives no rate for: the window leads to the page where one is
// typed, that page is ready for this currency, and the price then counts at that rate.
test('a price in another currency, from a missing rate to the balance', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const name = `Taipei ${Date.now()}`;
	await page.goto('/net-worth');
	await page.getByRole('button', { name: m.net_worth_new() }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.locator('input[name=name]').fill(name);
	await dialog.getByRole('combobox', { name: 'Type' }).click();
	await page.getByRole('option', { name: m.net_worth_type_investment() }).click();
	await dialog.locator('input[name=balance]').fill('1000');
	await dialog.getByRole('button', { name: m.common_save() }).click();
	await expect(dialog).toBeHidden();
	await page
		.getByRole('button', { name: m.common_actions_for({ name }) })
		.locator(`xpath=ancestor::div[contains(., "${name}")][.//a][1]`)
		.getByRole('link', { name: m.positions_track() })
		.click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	const positions = page.url();
	const main = page.getByRole('main');

	const fillPosition = async () => {
		await page.getByRole('button', { name: m.positions_add(), exact: true }).click();
		await dialog.locator('input[name=name]').fill('Chips');
		await dialog.locator('input[name=quantity]').fill('10');
		await dialog.getByRole('button', { name: m.positions_other_currency() }).click();
		await dialog.getByRole('combobox', { name: m.positions_currency() }).click();
		await page.keyboard.type('TWD');
		await page.getByRole('option', { name: /^TWD/ }).click();
		await dialog.locator('input[name=price]').fill('700');
	};
	await fillPosition();
	await expect(dialog).toContainText(m.positions_error_rate({ currency: 'TWD' }), {
		timeout: 40_000
	});
	await dialog.getByRole('link', { name: m.positions_rate_type() }).click();

	await expect(page).toHaveURL(/\/settings\/exchange-rates\?currency=TWD$/);
	await expect(page.locator('input[name=currency]').first()).toHaveValue('TWD');
	await page.locator('input[name=rate]').fill('35');
	await page.locator('form:has(input[name=rate]) button[type=submit]').click();
	await expect(main).toContainText('35');

	await page.goto(positions);
	await fillPosition();
	await expect(dialog).toContainText(/1 TWD = 0[.,]0285714 EUR/);
	await dialog.getByRole('button', { name: m.common_save() }).click();
	await expect(dialog).toBeHidden();
	// 10 x 700 at 35 for one euro.
	await expect(main).toContainText(/200[.,]00/);
	await expect(main).toContainText(/1\D?000[.,]00/);

	// The other specs count the accounts of this page.
	const gone = await page.request.post('/net-worth?/delete', {
		form: { id: new URL(positions).pathname.split('/').at(-1)! },
		headers: { origin: new URL(positions).origin, 'x-sveltekit-action': 'true' }
	});
	expect((await gone.json()).type).toBe('success');
});
