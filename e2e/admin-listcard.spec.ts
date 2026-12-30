import { expect, test } from './fixtures';
import { E2E_USER_EMAIL } from './seed';
import * as m from '../src/lib/paraglide/messages';

// Wave 3 of the component repository migration (page 6/6, closing this chantier): /admin's
// mobile user list now wraps each row in the shared ListCard. Reset password (a meaningful
// but non-destructive admin action) stays always visible; delete account (destructive —
// cascades transactions/categories/budgets) moves behind ListCard's tap-to-expand details
// slot, using expandAriaLabel so each row's toggle has a unique accessible name per email —
// same pattern as /rules, /categories, /imports. The current admin's own row ("Vous-même")
// keeps having no reset/delete/expand at all, matching the system-category treatment on
// /categories (no actions rendered means no ListCard details slot at all).
//
// The invitations list is also wrapped in ListCard for consistent card chrome, but — unlike
// every other list in this migration wave — revoke stays always visible rather than behind
// the expand toggle: an invitation row has exactly one action, and hiding a card's sole
// action behind a tap adds friction with no decluttering benefit (per UX review).
//
// /admin requires ADMIN role, but the suite's shared storageState session is a plain USER
// (deliberate, see e2e/seed.ts's comment on why). This spec logs in fresh as the disposable
// bootstrap admin account instead of using the shared session — that account is real, has
// ADMIN role, is never deleted (self-deletion is blocked), and its credentials are fixed in
// e2e/seed.ts.
test.describe('admin mobile ListCard', () => {
	test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });

	test.beforeEach(async ({ page }) => {
		await page.goto('/login');
		await page.getByLabel(m.login_email_label()).fill('e2e-bootstrap-admin@budgetpilot.test');
		await page
			.getByRole('textbox', { name: m.login_password_label(), exact: false })
			.fill('E2eFirstAccount123!');
		await page.getByRole('button', { name: m.login_submit() }).click();
		await expect(page).not.toHaveURL(/\/login/);
	});

	test("reset password and delete are in the card's « ⋮ » menu", async ({ page }) => {
		await page.goto('/admin');

		const targetCard = page
			.getByRole('main')
			.getByRole('listitem')
			.filter({ hasText: E2E_USER_EMAIL });

		await expect(targetCard.getByRole('button', { name: m.admin_reset_password() })).toHaveCount(0);
		await expect(
			targetCard.getByRole('button', { name: m.common_delete(), exact: true })
		).toHaveCount(0);

		const menu = targetCard.getByRole('button', {
			name: m.common_actions_for({ name: E2E_USER_EMAIL })
		});
		await expect(menu).toBeVisible();
		await menu.click();
		await expect(page.getByRole('menuitem', { name: m.admin_reset_password() })).toBeVisible();
		await page.getByRole('menuitem', { name: m.common_delete() }).click();

		await expect(page.getByRole('dialog', { name: m.admin_delete_confirm_title() })).toBeVisible();
	});

	// #1878: the page stays, and an error is said in the dialog that caused it.
	test('a row opens the card of the member, and its actions do not reload the page', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto(`/admin?q=${E2E_USER_EMAIL}`);
		await page.evaluate(() => (document.documentElement.dataset.kept = 'yes'));

		await page
			.getByRole('row')
			.filter({ hasText: E2E_USER_EMAIL })
			.getByRole('cell')
			.nth(2)
			.click();
		const card = page.getByRole('dialog', { name: E2E_USER_EMAIL });
		await expect(card.getByText(m.admin_member_sessions())).toBeVisible();
		await card.getByRole('button', { name: m.common_delete() }).click();

		const question = page.getByRole('dialog', { name: m.admin_delete_confirm_title() });
		await question.getByRole('textbox').fill('not the password');
		await question.getByRole('button', { name: m.common_delete() }).click();
		await expect(question.getByRole('alert')).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('data-kept', 'yes');
	});

	test("the current admin's own row has no expand toggle (no reset/delete available)", async ({
		page
	}) => {
		await page.goto('/admin');

		const selfCard = page
			.getByRole('main')
			.getByRole('listitem')
			.filter({ has: page.getByText(m.admin_you(), { exact: true }) });

		await expect(selfCard.getByText(m.admin_you())).toBeVisible();
		await expect(selfCard.getByRole('button', { name: m.admin_reset_password() })).toHaveCount(0);
		await expect(selfCard.locator('button[aria-expanded]')).toHaveCount(0);
	});

	test('creating an invitation shows it with revoke always visible (no expand toggle)', async ({
		page
	}) => {
		await page.goto('/admin/invitations');

		const inviteEmail = 'e2e-listcard-invite@budgetpilot.test';
		const inviteForm = page.locator('form[action="?/createInvitation"]');
		await inviteForm.getByLabel(m.admin_invitation_email_label()).fill(inviteEmail);
		await inviteForm.getByRole('button', { name: m.admin_invitation_create() }).click();

		const inviteCard = page
			.getByRole('main')
			.getByRole('listitem')
			.filter({ hasText: inviteEmail })
			.first();
		await expect(inviteCard).toBeVisible();
		const revoke = {
			name: m.common_action_named({ action: m.admin_invitation_revoke(), name: inviteEmail }),
			exact: true
		};

		await expect(inviteCard.getByRole('button', revoke)).toBeVisible();
		await expect(inviteCard.locator('button[aria-expanded]')).toHaveCount(0);

		await inviteCard.getByRole('button', revoke).click();
		await expect(
			page.getByRole('dialog', { name: m.admin_invitation_revoke_confirm_title() })
		).toBeVisible();
	});

	// #1878: the narrowed list is an address, and an action posted from it comes back to it.
	test('an action keeps the search it was made from', async ({ page }) => {
		await page.goto('/admin/invitations');
		for (const email of ['e2e-kept-1@budgetpilot.test', 'e2e-kept-2@budgetpilot.test']) {
			await page.getByLabel(m.admin_invitation_email_label()).fill(email);
			await page.getByRole('button', { name: m.admin_invitation_create() }).click();
			await expect(page.getByLabel(m.admin_invitation_link_aria())).toBeVisible();
			await page.goto('/admin/invitations');
		}

		await page.goto('/admin/invitations?q=e2e-kept');
		const cards = page.getByRole('main').getByRole('listitem').filter({ hasText: 'e2e-kept' });
		await expect(cards).toHaveCount(2);
		await cards.first().getByRole('button', { name: m.admin_invitation_revoke() }).click();
		await page
			.getByRole('dialog', { name: m.admin_invitation_revoke_confirm_title() })
			.getByRole('button', { name: m.admin_invitation_revoke() })
			.click();

		await expect(page.getByText(m.admin_invitation_revoked())).toBeVisible();
		await expect(cards).toHaveCount(1);
		expect(new URL(page.url()).searchParams.get('q')).toBe('e2e-kept');
	});
});
