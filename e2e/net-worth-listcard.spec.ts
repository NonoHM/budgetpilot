import { expect, test } from './fixtures';
import { SEEDED_NET_WORTH_ACCOUNT_NAME } from './seed';
import * as m from '../src/lib/paraglide/messages';

// /net-worth's account card is the same at every width (#1295): edit and delete sit beside the
// account name, and delete still opens the confirmation dialog in one tap. It replaced a ListCard
// whose full-width « ··· » row existed only to reveal delete. Targets the seeded account
// (see e2e/seed.ts).
test.describe('net-worth account card at 390', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('edit and delete are visible beside the name; delete opens the confirmation', async ({
		page
	}) => {
		await page.goto('/net-worth');

		const editButton = page.getByRole('button', {
			name: m.net_worth_edit_aria({ name: SEEDED_NET_WORTH_ACCOUNT_NAME })
		});
		const deleteButton = page.getByRole('button', {
			name: m.net_worth_delete_aria({ name: SEEDED_NET_WORTH_ACCOUNT_NAME })
		});
		await expect(editButton).toBeVisible();
		await expect(deleteButton).toBeVisible();

		await deleteButton.click();
		await expect(
			page.getByRole('dialog', {
				name: m.net_worth_delete_confirm_title({ name: SEEDED_NET_WORTH_ACCOUNT_NAME })
			})
		).toBeVisible();
	});
});
