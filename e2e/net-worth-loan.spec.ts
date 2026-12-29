import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

// #191: a debt entered with its payment goes from the form to its schedule, and back through an edit.
test('a loan is entered with an end date, read year by year, then corrected', async ({ page }) => {
	const name = `Loan ${Date.now()}`;
	const nextYear = new Date().getUTCFullYear() + 1;

	await page.goto('/net-worth');
	await page.getByRole('button', { name: m.net_worth_new() }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.locator('input[name=name]').fill(name);
	await dialog.getByRole('combobox', { name: 'Type' }).click();
	await page.getByRole('option', { name: m.net_worth_type_debt() }).click();
	await dialog.locator('input[name=balance]').fill('12000');
	await dialog.getByRole('button', { name: new RegExp(m.loan_section()) }).click();
	await dialog.locator('input[name=loanPayment]').fill('1100');
	await dialog.getByLabel(m.loan_end_label()).fill(`05/12/${nextYear}`);
	await expect(dialog.getByText(m.loan_found_rate(), { exact: true })).toBeVisible();
	await dialog.getByRole('button', { name: m.common_save() }).click();
	await expect(dialog).toBeHidden();

	// The smallest box holding both the account's menu and the way to its repayment.
	const card = page
		.getByRole('button', { name: m.common_actions_for({ name }) })
		.locator(`xpath=ancestor::div[contains(., "${name}")][1]`);
	await card.getByRole('link', { name: new RegExp(m.loan_schedule()) }).click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	await page.getByRole('button', { name: new RegExp(`^${nextYear}`) }).click();
	await expect(page.getByRole('row')).toHaveCount(13);

	await page.getByRole('button', { name: new RegExp(m.common_edit()) }).click();
	await page.getByRole('dialog').locator('input[name=loanPayment]').fill('');
	await page.getByRole('dialog').locator('button[type=submit]').click();
	// No payment left to follow: the page has nothing to show and gives the list back.
	await expect(page).toHaveURL(/\/net-worth$/);
	await expect(card.getByRole('button', { name: m.loan_track() })).toBeVisible();
});
