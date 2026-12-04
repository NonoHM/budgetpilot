import { expect, test } from './fixtures';
import { SEEDED_NET_WORTH_ACCOUNT_NAME } from './seed';
import * as m from '../src/lib/paraglide/messages';

// /net-worth's account card is the same at every width (#1295): one « ⋮ » at its top right holds
// edit and delete, and delete still opens the confirmation dialog. Targets the seeded account
// (see e2e/seed.ts).
test.describe('net-worth account card at 390', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('the card menu offers edit and delete; delete opens the confirmation', async ({ page }) => {
		await page.goto('/net-worth');

		await page
			.getByRole('button', {
				name: m.common_actions_for({ name: SEEDED_NET_WORTH_ACCOUNT_NAME })
			})
			.click();
		await expect(page.getByRole('menuitem', { name: m.common_edit() })).toBeVisible();
		await page.getByRole('menuitem', { name: m.common_delete() }).click();
		await expect(
			page.getByRole('dialog', {
				name: m.net_worth_delete_confirm_title({ name: SEEDED_NET_WORTH_ACCOUNT_NAME })
			})
		).toBeVisible();
	});
});
