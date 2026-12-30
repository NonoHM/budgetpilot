import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openSqlite } from './support/sqlite';
import { E2E_BASE_URL } from './config';
import { E2E_USER_EMAIL, E2E_USER_PASSWORD } from './seed';
import * as m from '../src/lib/paraglide/messages';

/**
 * API access (#1523) on the built server: a token made on the page opens the API until the page
 * revokes it. The headers and the refusals are read here because only the real `sequence(...)` puts
 * `handleApi` inside the security headers and behind the body limit.
 *
 * EACH TEST SIGNS IN ON ITS OWN SESSION, as in reauth-dialog.spec.ts: creating a token replaces the
 * cookie, which would leave the suite's shared one dead.
 */

test.use({ storageState: { cookies: [], origins: [] } });

const ACCOUNTS = `${E2E_BASE_URL}/api/v1/accounts`;

async function signIn(page: Page): Promise<void> {
	await page.goto('/login');
	await page.getByLabel(m.login_email_label()).fill(E2E_USER_EMAIL);
	await page.getByRole('textbox', { name: m.login_password_label() }).fill(E2E_USER_PASSWORD);
	await page.getByRole('button', { name: m.login_submit() }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

/** The two groups of permissions hold the same words: « Transactions » can be read, and changed. */
const permission = (dialog: Locator, group: () => string, name: () => string) =>
	dialog.getByRole('group', { name: group() }).getByRole('checkbox', { name: name(), exact: true });
/** Each group is folded until opened, and closes the other. */
const unfold = async (dialog: Locator, group: () => string) => {
	const row = dialog.getByRole('button', { name: new RegExp(`^${group()} `) });
	if ((await row.getAttribute('aria-expanded')) === 'false') await row.click();
};
const toggle = (dialog: Locator, group: () => string, name: () => string) =>
	dialog.getByRole('group', { name: group() }).getByText(name(), { exact: true }).click();

const read = (request: APIRequestContext, token: string) =>
	request.get(ACCOUNTS, { headers: { Authorization: `Bearer ${token}` } });

for (const width of [390, 1280]) {
	test.describe(`at ${width}`, () => {
		test.use({ viewport: { width, height: 844 } });

		test('a token is created, shown once, reads the account, and is revoked', async ({
			page,
			request
		}) => {
			const name = `Script ${width}`;
			await signIn(page);
			await page.goto('/settings?view=account');
			await page.getByRole('link', { name: m.api_title() }).click();
			await page.getByRole('button', { name: m.api_create(), exact: true }).click();

			const creation = page.getByRole('dialog');
			await creation.getByRole('textbox', { name: m.api_name_label() }).fill(name);
			const password = creation.getByRole('textbox', { name: m.login_password_label() });
			const create = creation.getByRole('button', { name: m.api_create_confirm(), exact: true });

			// Accounts only: the three others are left out.
			await unfold(creation, m.api_scope_label);
			for (const left of [m.api_scope_transactions, m.api_scope_budgets, m.api_scope_net_worth]) {
				await toggle(creation, m.api_scope_label, left);
				await expect(permission(creation, m.api_scope_label, left)).not.toBeChecked();
			}

			// A day of one's own, on the calendar: tomorrow is the first one it takes.
			await creation.getByLabel(m.api_expiry_label(), { exact: true }).click();
			await page.getByRole('option', { name: m.api_expiry_other() }).click();
			const otherDay = creation.getByRole('button', { name: m.api_expiry_other() });
			await expect(otherDay).toHaveAttribute('aria-expanded', 'true');
			await creation
				.getByRole('button', { name: m.transactions_period_calendar_prev_month() })
				.click();
			await creation
				.locator('[data-bits-day]:not([data-outside-month]):not([data-disabled])')
				.first()
				.click();
			await expect(otherDay).toHaveAttribute('aria-expanded', 'false');
			const lastDay = await otherDay.innerText();

			// A wrong password is answered in the dialog, and what was typed stays.
			await password.fill('not-the-password');
			await create.click();
			await expect(creation.getByRole('alert')).toBeVisible();
			await expect(creation.getByRole('textbox', { name: m.api_name_label() })).toHaveValue(name);

			// A name of spaces is refused too: the retry goes back to the name, not to the password.
			await creation.getByRole('button', { name: m.common_retry() }).click();
			await expect(password).toBeFocused();
			await password.fill(E2E_USER_PASSWORD);
			await creation.getByRole('textbox', { name: m.api_name_label() }).fill('   ');
			await create.click();
			await creation.getByRole('button', { name: m.common_retry() }).click();
			await expect(creation.getByRole('textbox', { name: m.api_name_label() })).toBeFocused();
			await creation.getByRole('textbox', { name: m.api_name_label() }).fill(name);

			await create.click();
			const shown = page.getByRole('dialog', { name: m.api_created_title() });
			await expect(shown).toBeVisible();
			await expect(shown.getByRole('button', { name: m.api_copy_token_aria() })).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(shown).toBeVisible();
			const token = await shown.locator('code').first().innerText();
			await expect(shown.locator('code').last()).toContainText(`${token}" ${ACCOUNTS}`);

			const answer = await read(request, token);
			expect(answer.status()).toBe(200);
			expect((await answer.json()).data.length).toBeGreaterThan(0);
			expect(answer.headers()).toMatchObject({
				'content-type': 'application/json',
				'cache-control': expect.stringContaining('no-store'),
				'x-content-type-options': 'nosniff'
			});

			const head = await request.head(ACCOUNTS, { headers: { Authorization: `Bearer ${token}` } });
			expect(head.status()).toBe(200);
			expect((await head.body()).length).toBe(0);

			const left = await request.get(`${E2E_BASE_URL}/api/v1/net-worth`, {
				headers: { Authorization: `Bearer ${token}` }
			});
			expect(left.status()).toBe(403);

			await shown.getByRole('button', { name: m.api_done() }).click();
			await expect(shown).toBeHidden();
			await page.reload();
			await expect(page.getByText(name, { exact: true })).toBeVisible();
			await expect(page.getByText(token)).toHaveCount(0);
			const row = page.getByRole('listitem').filter({ hasText: name });
			await expect(row).toContainText(lastDay.trim());
			await expect(row).toContainText(m.api_reads({ what: m.api_scope_accounts().toLowerCase() }));

			await page.getByRole('button', { name: m.api_revoke_aria({ name }) }).click();
			await page
				.getByRole('dialog')
				.getByRole('button', { name: m.api_revoke(), exact: true })
				.click();
			await expect(page.getByText(name, { exact: true })).toHaveCount(0);
			expect((await read(request, token)).status()).toBe(401);
		});
	});
}

test('a signed-in browser reads nothing through the API, and learns so in JSON', async ({
	page
}) => {
	await signIn(page);
	for (const path of [
		'/api/v1/accounts',
		'/api/v1/nothing',
		'/api',
		'/%61pi/v1/accounts',
		'/api/v1/accounts/__data.json'
	]) {
		const answer = await page.request.get(path);
		expect(answer.status(), path).toBe(401);
		expect(answer.headers()).toMatchObject({
			'content-type': 'application/problem+json',
			'www-authenticate': 'Bearer realm="BudgetPilot"',
			'cache-control': expect.stringContaining('no-store'),
			'x-content-type-options': 'nosniff'
		});
	}
});

test('an oversized body is refused before anything reads it', async ({ request }) => {
	const answer = await request.post(ACCOUNTS, {
		headers: { 'content-type': 'application/json' },
		data: 'a'.repeat(1024 * 1024)
	});
	expect(answer.status()).toBe(413);
});

test('the command shown calls a route the token can read', async ({ page, request }) => {
	await signIn(page);
	await page.goto('/settings/api');
	await page.getByRole('button', { name: m.api_create(), exact: true }).click();
	const creation = page.getByRole('dialog');
	await creation.getByRole('textbox', { name: m.api_name_label() }).fill('Net worth only');
	await unfold(creation, m.api_scope_label);
	for (const left of [m.api_scope_accounts, m.api_scope_transactions, m.api_scope_budgets]) {
		await toggle(creation, m.api_scope_label, left);
	}
	await creation.getByRole('textbox', { name: m.login_password_label() }).fill(E2E_USER_PASSWORD);
	await creation.getByRole('button', { name: m.api_create_confirm(), exact: true }).click();
	const shown = page.getByRole('dialog', { name: m.api_created_title() });
	const command = await shown.locator('code').last().innerText();
	const [, token, url] = /"Authorization: Bearer (\S+)" (\S+)/.exec(command) ?? [];
	expect(url).toBe(`${E2E_BASE_URL}/api/v1/net-worth`);
	const answer = await request.get(url, { headers: { Authorization: `Bearer ${token}` } });
	expect(answer.status()).toBe(200);
});

test('a token allowed to change transactions adds one, files it, and leaves a trace', async ({
	page,
	request
}) => {
	const name = 'Phone shortcut';
	await signIn(page);
	await page.goto('/settings/api');
	await page.getByRole('button', { name: m.api_create(), exact: true }).click();
	const creation = page.getByRole('dialog');
	await creation.getByRole('textbox', { name: m.api_name_label() }).fill(name);
	// Changing anything is never chosen for the member.
	const group = creation.getByRole('button', {
		name: new RegExp(`^${m.api_scope_write_label()} `)
	});
	await expect(group).toHaveAccessibleName(`${m.api_scope_write_label()} ${m.api_scope_none()}`);
	await unfold(creation, m.api_scope_write_label);
	const write = permission(creation, m.api_scope_write_label, m.api_scope_transactions);
	for (const each of [m.api_scope_transactions, m.api_scope_budgets, m.api_scope_net_worth]) {
		await expect(permission(creation, m.api_scope_write_label, each)).not.toBeChecked();
	}
	await toggle(creation, m.api_scope_write_label, m.api_scope_transactions);
	await expect(write).toBeChecked();
	await toggle(creation, m.api_scope_write_label, m.api_scope_receipts);
	// Folds it: what is ticked stays named on its row, and is still sent.
	await unfold(creation, m.api_scope_label);
	// The reads of 1.6 are ticked. A later one is the member's own choice (#1799).
	for (const each of [
		m.api_scope_net_worth_history,
		m.api_scope_goals,
		m.api_scope_rules,
		m.api_scope_notes,
		m.api_scope_recurring,
		m.api_scope_alerts,
		m.api_scope_exchange_rates,
		m.api_scope_reports,
		m.api_scope_imports,
		m.api_scope_bank_connections,
		m.api_scope_statement_balances,
		m.api_scope_receipts
	]) {
		await expect(permission(creation, m.api_scope_label, each)).not.toBeChecked();
	}
	await expect(group).toHaveAttribute('aria-expanded', 'false');
	await expect(group).toContainText(m.api_scope_transactions());
	for (const left of [
		m.api_scope_accounts,
		m.api_scope_transactions,
		m.api_scope_budgets,
		m.api_scope_net_worth
	]) {
		await toggle(creation, m.api_scope_label, left);
	}
	await creation.getByRole('textbox', { name: m.login_password_label() }).fill(E2E_USER_PASSWORD);
	await creation.getByRole('button', { name: m.api_create_confirm(), exact: true }).click();
	const shown = page.getByRole('dialog', { name: m.api_created_title() });
	const token = await shown.locator('code').first().innerText();
	// It reads nothing, so there is no command to try it with.
	await expect(shown.locator('code')).toHaveCount(1);
	await shown.getByRole('button', { name: m.api_done() }).click();
	const row = page.getByRole('listitem').filter({ hasText: name });
	await expect(row).toContainText(m.api_scope_receipts().toLowerCase());
	await expect(row).toContainText(m.api_writes({ what: m.api_scope_transactions().toLowerCase() }));
	await expect(row).not.toContainText(m.api_reads({ what: '' }).trim());

	const url = `${E2E_BASE_URL}/api/v1/transactions`;
	const headers = { Authorization: `Bearer ${token}`, 'Idempotency-Key': 'e2e-shortcut-1' };
	const data = {
		date: new Date().toISOString().slice(0, 10),
		label: '<b>Shortcut</b> bakery',
		amount: '-4.20',
		tags: ['From phone']
	};
	const added = await request.post(url, { headers, data });
	expect(added.status(), await added.text()).toBe(201);
	expect(added.headers()).toMatchObject({
		'content-type': 'application/json',
		'cache-control': expect.stringContaining('no-store')
	});
	const { id } = (await added.json()).data;
	expect((await (await request.post(url, { headers, data })).json()).data.id).toBe(id);
	expect((await request.get(url, { headers })).status()).toBe(403);
	const changed = await request.patch(`${url}/${id}`, { headers, data: { note: 'Two baguettes' } });
	expect(changed.status(), await changed.text()).toBe(200);

	// A file goes past the 16 KiB of every other body, and only with a token (#1802).
	const file = {
		'Content-Type': 'application/pdf',
		'File-Name': 'caf%C3%A9.pdf',
		'Idempotency-Key': 'e2e-receipt-1'
	};
	const bytes = Buffer.from(`%PDF-1.4\n%${'x'.repeat(60_000)}\n%%EOF\n`);
	const attached = await request.post(`${url}/${id}/receipts`, {
		headers: { ...headers, ...file },
		data: bytes
	});
	expect(attached.status(), await attached.text()).toBe(201);
	const refused = await request.post(`${url}/${id}/receipts`, { headers: file, data: bytes });
	expect([refused.status(), refused.headers()['connection']]).toEqual([401, 'close']);

	await page.goto(`/transactions?selected=${id}`);
	await expect(page.getByText('café.pdf').filter({ visible: true }).first()).toBeVisible();
	await expect(page.getByText(data.label).filter({ visible: true }).first()).toBeVisible();
	await page
		.getByRole('button', { name: m.transactions_traceability_heading() })
		.filter({ visible: true })
		.click();
	await expect(
		page.getByText(m.transactions_added_by_api_label()).filter({ visible: true })
	).toBeVisible();
	await expect(page.getByText(name, { exact: true }).filter({ visible: true })).toBeVisible();

	await page.goto('/settings?view=account');
	await expect(page.getByText(m.settings_activity_api_write_many({ count: 3 }))).toBeVisible();

	// The specs share one database, and others count what is unfiled and untagged.
	const db = openSqlite('e2e/.data/test.db');
	db.prepare('delete from "Transaction" where id = ?').run(id);
	db.prepare('delete from Tag where name = ?').run(data.tags[0]);
	db.close();
});
