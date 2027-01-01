import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';
import { SEEDED_BUDGET_CATEGORY } from './seed';

// #1750: the server stores what a form holds and the answer never comes back. The form stays as it
// was typed, says so, and sending it again adds nothing.

/** The next answer to this action is lost, once the server has given it. */
async function loseNextAnswer(page: Page, action: string) {
	const lost = { count: 0 };
	await page.route(
		(url) => url.search.startsWith(`?/${action}`),
		async (route) => {
			if (lost.count > 0) return route.fallback();
			lost.count += 1;
			expect((await route.fetch()).ok()).toBe(true);
			// Closed now, the form would lose its key, and the message would show on the next one.
			await page.keyboard.press('Escape');
			await route.abort('connectionreset');
		}
	);
	return lost;
}

const unconfirmed = (page: Page) =>
	page.getByRole('dialog').getByText(m.form_error_unconfirmed(), { exact: true });

/** A transaction typed on this page, ready to be sent. */
async function typeTransaction(page: Page, path: string) {
	// Letters only: a long number in a label is masked on the page.
	const label = `Reponse ${crypto.randomUUID().replace(/[^a-f]/g, '')}`;
	await page.goto(path);
	await page.getByRole('button', { name: m.dashboard_manual_entry(), exact: true }).click();
	const dialog = page.getByRole('dialog', { name: m.dashboard_manual_modal_title() });
	await dialog.locator('input[name="label"]').fill(label);
	await dialog.locator('input[name="amount"]').fill('12,34');
	const category = dialog.getByLabel(m.budgets_field_category());
	await category.click();
	await category.pressSequentially(SEEDED_BUDGET_CATEGORY, { delay: 20 });
	await page.getByRole('option', { name: SEEDED_BUDGET_CATEGORY, exact: true }).click();
	const submit = dialog.getByRole('button', { name: m.dashboard_submit_add(), exact: true });
	return { label, dialog, submit };
}

test('a transaction whose answer was lost is stored once when sent again', async ({ page }) => {
	const { label, dialog, submit } = await typeTransaction(page, '/');
	const lost = await loseNextAnswer(page, 'createTransaction');
	await submit.click();
	await expect(unconfirmed(page)).toBeVisible();
	expect(lost.count).toBe(1);
	await expect(dialog.locator('input[name="label"]')).toHaveValue(label);
	await expect(dialog.locator('input[name="amount"]')).toHaveValue('12,34');

	await submit.click();
	await expect(dialog).toBeHidden();
	await page.goto(`/transactions?q=${encodeURIComponent(label)}`);
	await expect(page.getByText(label).filter({ visible: true })).toHaveCount(1);
});

test('a form closed after a lost answer shows what was stored', async ({ page }) => {
	const { label, dialog, submit } = await typeTransaction(page, '/transactions');
	await loseNextAnswer(page, 'createTransaction');
	await submit.click();
	await expect(unconfirmed(page)).toBeVisible();
	await dialog.getByRole('button', { name: m.common_cancel() }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByText(label).filter({ visible: true }).first()).toBeVisible();
});

test('a savings goal whose answer was lost is stored once when sent again', async ({ page }) => {
	const name = `Lost goal ${Date.now()}`;
	await page.goto('/net-worth');
	await page.getByRole('button', { name: m.savings_goals_new(), exact: true }).click();
	const dialog = page.getByRole('dialog', { name: m.savings_goal_modal_create_title() });
	await dialog.locator('input[name="name"]').fill(name);
	await dialog.locator('input[name="targetAmount"]').fill('1000');

	const lost = await loseNextAnswer(page, 'createSavingsGoal');
	const submit = dialog.getByRole('button', { name: m.savings_goal_submit_create() });
	await submit.click();
	await expect(unconfirmed(page)).toBeVisible();
	expect(lost.count).toBe(1);
	const goals = page.locator('section').filter({ hasText: m.savings_goals_title() }).last();
	await expect(dialog.locator('input[name="name"]')).toHaveValue(name);
	await expect(dialog.locator('input[name="targetAmount"]')).toHaveValue('1000');

	// Corrected meanwhile: saying « saved » would be false, and the first one is there.
	await dialog.locator('input[name="targetAmount"]').fill('2000');
	await submit.click();
	await expect(dialog.getByText(m.form_error_already_saved())).toBeVisible();

	// Opened again, the form is a new one: nothing was said of it yet.
	await dialog.getByRole('button', { name: m.common_cancel() }).click();
	await expect(dialog).toBeHidden();
	// The page behind shows the first one by now, past the first three if there are more.
	const all = goals.locator('button[aria-controls="savings-goals-list"]');
	await expect(goals.getByText(name).or(all).first()).toBeVisible();
	if (await all.isVisible()) await all.click();
	await expect(goals.getByText(name)).toHaveCount(1);
	await page.getByRole('button', { name: m.savings_goals_new(), exact: true }).click();
	await expect(dialog).toBeVisible();
	await expect(dialog.getByText(m.form_error_already_saved())).toHaveCount(0);
});
