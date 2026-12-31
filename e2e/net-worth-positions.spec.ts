import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

// #1460: an investment account goes from one balance to its positions, and the balance follows them.
for (const width of [390, 1280]) {
	test(`positions come out of the balance, then make it, at ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 844 });
		const name = `PEA ${Date.now()}`;
		await page.goto('/net-worth');
		await page.getByRole('button', { name: m.net_worth_new() }).first().click();
		const dialog = page.getByRole('dialog');
		await dialog.locator('input[name=name]').fill(name);
		await dialog.getByRole('combobox', { name: 'Type' }).click();
		await page.getByRole('option', { name: m.net_worth_type_investment() }).click();
		await dialog.locator('input[name=balance]').fill('1000');
		await dialog.getByRole('button', { name: m.common_save() }).click();
		await expect(dialog).toBeHidden();

		const card = page
			.getByRole('button', { name: m.common_actions_for({ name }) })
			.locator(`xpath=ancestor::div[contains(., "${name}")][.//a][1]`);
		await card.getByRole('link', { name: m.positions_track() }).click();
		await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
		const main = page.getByRole('main');

		await page.getByRole('button', { name: m.positions_add(), exact: true }).click();
		await dialog.locator('input[name=name]').fill('World fund');
		await dialog.locator('input[name=quantity]').fill('10');
		await dialog.locator('input[name=price]').fill('60');
		await dialog.getByRole('button', { name: m.positions_details() }).click();
		await dialog.locator('input[name=paid]').fill('500');
		await expect(dialog.locator('input[name=cash]')).toHaveValue(/^400/);
		await dialog.getByRole('button', { name: m.common_save() }).click();
		await expect(dialog).toBeHidden();
		await expect(main).toContainText(/1\D?000[.,]00/);

		await page.getByRole('button', { name: m.positions_update(), exact: true }).click();
		await dialog.locator('input[name^="price:"]').fill('65');
		await dialog.getByRole('button', { name: m.common_save() }).click();
		await expect(dialog).toBeHidden();
		await expect(main).toContainText(/1\D?050[.,]00/);

		// 650 for 500 paid, on the account and on the position.
		await expect(main).toContainText(/\(\+30[.,]0\s?%\)/);

		// Its name changes, and nothing it is worth.
		await main.getByRole('button', { name: m.common_edit(), exact: true }).first().click();
		await expect(dialog).toContainText(m.positions_account_description());
		await dialog.locator('input[name=name]').fill(`${name} b`);
		await dialog.locator('button[type=submit]').click();
		await expect(page.getByRole('heading', { level: 1, name: `${name} b` })).toBeVisible();
		await expect(main).toContainText(/1\D?050[.,]00/);

		await page.goto('/net-worth');
		const renamed = page
			.getByRole('button', { name: m.common_actions_for({ name: `${name} b` }) })
			.locator(`xpath=ancestor::div[contains(., "${name}")][.//a][1]`);
		await expect(renamed).toContainText(/1\D?050[.,]00/);
		await expect(renamed).toContainText(/\+\D*150[.,]00.*\(\+30[.,]0\s?%\)/);
		await renamed.getByRole('link', { name: m.positions_open() }).click();

		if (width < 1024) {
			await page
				.getByRole('button', { name: m.common_actions_for({ name: 'World fund' }) })
				.click();
			await page.getByRole('menuitem', { name: m.common_delete() }).click();
		} else {
			await page
				.getByRole('row', { name: /World fund/ })
				.getByRole('button')
				.last()
				.click();
		}
		await expect(dialog).toContainText(m.positions_unchanged());
		await dialog.getByRole('button', { name: m.common_delete() }).click();
		await expect(dialog).toBeHidden();
		await expect(main).not.toContainText('World fund');
		await expect(main).toContainText(/1\D?050[.,]00/);

		// The other specs count the accounts of this page.
		const id = new URL(page.url()).pathname.split('/').at(-1)!;
		const gone = await page.request.post('/net-worth?/delete', {
			form: { id },
			headers: { origin: new URL(page.url()).origin, 'x-sveltekit-action': 'true' }
		});
		expect((await gone.json()).type).toBe('success');
	});
}
