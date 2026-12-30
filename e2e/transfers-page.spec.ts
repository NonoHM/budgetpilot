import { expect, test } from './fixtures';
import { openSqlite } from './support/sqlite';
import { E2E_USER_EMAIL } from './seed';
import * as m from '../src/lib/paraglide/messages';

/** #1913: more proposals than Transactions shows, linked and undone on their own page. */
const PAIRS = 52;
const DAY = '2024-03-10T00:00:00.000+00:00';
const key = `transfers-${Date.now()}`;

test.beforeAll(() => {
	const db = openSqlite('e2e/.data/test.db');
	for (const side of ['out', 'in']) {
		db.prepare(
			`INSERT INTO Account (id, userId, name, currency, exponent, source, createdAt, updatedAt)
			SELECT ?, id, ?, 'EUR', 2, 'csv', ?, ? FROM User WHERE email = ?`
		).run(`${key}-${side}`, `${key}-${side}`, DAY, DAY, E2E_USER_EMAIL);
		for (let i = 0; i < PAIRS; i += 1) {
			db.prepare(
				`INSERT INTO "Transaction" (id, categoryId, userId, accountId, date, label, amountCents, currency,
					exponent, type, source, createdAt, updatedAt)
				SELECT ?, (SELECT id FROM Category WHERE userId = User.id LIMIT 1), id, ?, ?, 'Transfer', ?, 'EUR', 2, ?, 'csv', ?, ? FROM User WHERE email = ?`
			).run(
				`${key}-${side}-${i}`,
				`${key}-${side}`,
				DAY,
				8_000_000 + i,
				side === 'out' ? 'expense' : 'income',
				DAY,
				DAY,
				E2E_USER_EMAIL
			);
		}
	}
	db.close();
});

test.afterAll(() => {
	const db = openSqlite('e2e/.data/test.db');
	db.prepare('DELETE FROM "Transaction" WHERE accountId LIKE ?').run(`${key}%`);
	db.prepare('DELETE FROM Account WHERE id LIKE ?').run(`${key}%`);
	db.close();
});

const count = (left: number) => m.transfers_count({ count: left });

test('leads from Transactions to every proposal, links the page in view, and undoes it', async ({
	page
}) => {
	await page.goto('/transactions');
	const band = page.getByTestId('transfer-pairs-band');
	await expect(band.getByRole('listitem')).toHaveCount(3);
	await band.getByRole('link', { name: m.dashboard_todo_see_all() }).click();
	await expect(page).toHaveURL(/\/transactions\/transfers$/);
	await expect(page.getByText(count(PAIRS), { exact: true })).toBeVisible();

	await page.goto('/transactions/transfers?page=2');
	await page.getByRole('button', { name: m.transfers_link_shown({ count: 2 }) }).click();
	await expect(page.getByText(count(PAIRS - 2), { exact: true })).toBeVisible();
	await page.getByRole('button', { name: m.transfer_pairs_undo() }).click();
	await expect(page.getByText(count(PAIRS), { exact: true })).toBeVisible();

	const row = page.getByRole('row').nth(1);
	await row.getByRole('button').click();
	await expect(page.getByText(count(PAIRS - 1), { exact: true })).toBeVisible();
	// The next row's button, never the top of the page.
	await expect(row.getByRole('button')).toBeFocused();
	await page.getByRole('button', { name: m.transfer_pairs_undo() }).click();
	await expect(page.getByText(count(PAIRS), { exact: true })).toBeVisible();
});

test.describe('without JavaScript', () => {
	test.use({ javaScriptEnabled: false });

	test('links one pair and undoes it', async ({ page }) => {
		await page.goto('/transactions/transfers');
		await page.getByRole('row').nth(1).getByRole('button').click();
		await expect(page.getByText(count(PAIRS - 1), { exact: true })).toBeVisible();
		await page.getByRole('button', { name: m.transfer_pairs_undo() }).click();
		await expect(page.getByText(count(PAIRS), { exact: true })).toBeVisible();
	});
});
