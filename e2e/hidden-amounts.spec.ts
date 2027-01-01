import { readdirSync } from 'node:fs';
import { request, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { E2E_API_HEADERS, E2E_BASE_URL } from './config';
import { openSqlite } from './support/sqlite';
import { assertOk, E2E_USER_EMAIL, submitForm } from './seed';
import * as m from '../src/lib/paraglide/messages';

/**
 * #1826: with the amounts hidden, no page writes one: not in the server's HTML, so the first paint is
 * already masked, and not once the scripts have run, `aria-label` and chart titles included. Every
 * page of the app is in one of the two lists, so a new screen has to be put in one.
 * #1905: nor the member's own name and email.
 */
const SHOWS_AMOUNTS = [
	'/',
	'/transactions',
	'/transactions/transfers',
	'/budgets',
	'/reports',
	'/net-worth',
	'/upcoming-bills',
	'/settings/accounts'
];
const SHOWS_NONE_HERE = [
	'/alerts',
	'/categories',
	'/import',
	'/imports',
	'/imports/bank-connections',
	'/receipts',
	'/rules',
	'/settings',
	'/settings/alerts',
	'/settings/api',
	'/settings/api/deletions',
	'/settings/exchange-rates',
	'/settings/exchange-rates/typed',
	'/settings/remembered-accounts',
	'/settings/remembered-columns',
	'/settings/security-activity',
	'/settings/sessions',
	'/settings/tags'
];
const NOT_VISITED: Record<string, string> = {
	'/force-password-change': 'before the app',
	'/forgot-password': 'before the app',
	'/login': 'before the app',
	'/login/verify-totp': 'before the app',
	'/register': 'before the app',
	'/reset-password': 'before the app',
	'/setup/origin-mismatch': 'before the app',
	'/two-factor-setup': 'before the app',
	'/admin': 'no amount, the emails it lists stay, and closed to a member',
	'/admin/invitations': 'no amount, the emails it lists stay, and closed to a member',
	'/admin/settings/[[category=adminSettings]]':
		'no amount, the emails it names stay, and closed to a member',
	'/admin/pdf': 'made-up amounts, to show the look of a file',
	'/settings/pdf': 'made-up amounts, to show the look of a file',
	'/import/columns': 'shows cells of the file, which the member reads to answer',
	'/imports/[batchId]/columns': 'shows cells of the file, compared with the statement',
	'/net-worth/[accountId]': 'opened below',
	'/settings/accounts/[accountId]': 'opened below'
};

/** A digit against a currency sign, on either side: « 1 234,56 € », « €1,234.56 ». */
const AMOUNT = /\d[\d\s.,]*(?:€|EUR|euros?\b)|(?:€|EUR)\s?\d/g;

const NAME = 'Zéphirine';
const IDENTITY = new RegExp(`${NAME}|${E2E_USER_EMAIL.replaceAll('.', '\\.')}`, 'g');

/** What the server sends, without the data its scripts carry. */
const written = (html: string) =>
	html
		.split(/<(?=script\b|style\b)/)
		.map((part, i) => (i === 0 ? part : part.slice(part.search(/<\/(script|style)>/))))
		.join('');

async function amountsOn(page: Page): Promise<string[]> {
	const texts = await page.evaluate(() => {
		const found: string[] = [];
		for (const element of document.body.querySelectorAll('*')) {
			if (element.closest('script, style')) continue;
			if (element.childElementCount === 0) found.push(element.textContent ?? '');
			else
				for (const node of element.childNodes)
					if (node.nodeType === Node.TEXT_NODE) found.push(node.textContent ?? '');
			for (const name of ['aria-label', 'aria-valuetext', 'title', 'alt'])
				found.push(element.getAttribute(name) ?? '');
		}
		return found;
	});
	return texts.flatMap((text) => text.match(AMOUNT) ?? []);
}

/** Everything the page holds, off-screen parts and attributes included. */
const identityOn = async (page: Page) =>
	written(await page.evaluate(() => document.body.outerHTML)).match(IDENTITY) ?? [];

/** Gives the address of the page of a debt being repaid, which no seed holds. */
async function createLoan(page: Page, name: string): Promise<string> {
	await page.goto('/net-worth');
	await page.getByRole('button', { name: m.net_worth_new() }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.locator('input[name=name]').fill(name);
	await dialog.getByRole('combobox', { name: 'Type' }).click();
	await page.getByRole('option', { name: m.net_worth_type_debt() }).click();
	await dialog.locator('input[name=balance]').fill('12000');
	await dialog.getByRole('button', { name: new RegExp(m.loan_section()) }).click();
	await dialog.locator('input[name=loanPayment]').fill('1100');
	await dialog.getByLabel(m.loan_end_label()).fill(`05/12/${new Date().getUTCFullYear() + 1}`);
	await expect(dialog.getByText(m.loan_found_rate(), { exact: true })).toBeVisible();
	await dialog.getByRole('button', { name: m.common_save() }).click();
	await expect(dialog).toBeHidden();
	return pageOf(page, name);
}

/** The page of an account, from its card. */
const pageOf = async (page: Page, name: string) =>
	(await page
		.getByRole('button', { name: m.common_actions_for({ name }) })
		.locator(`xpath=ancestor::div[contains(., "${name}")][.//a][1]`)
		.locator('a[href^="/net-worth/"]')
		.first()
		.getAttribute('href'))!;

/** The same for an account that holds a position, whose price shows only there (#1460). */
async function createHolding(page: Page, name: string): Promise<string> {
	const api = await request.newContext({
		baseURL: E2E_BASE_URL,
		extraHTTPHeaders: E2E_API_HEADERS,
		storageState: await page.context().storageState()
	});
	const account = { name, type: 'investment', balance: '500' };
	assertOk('investment', await submitForm(api, '/net-worth?/create', account));
	await page.goto('/net-worth');
	const path = await pageOf(page, name);
	const data = await (await page.request.get(`${path}/__data.json`)).text();
	const seen = /"([0-9a-f]{64})"/.exec(data)![1];
	const position = { name: 'Fund', quantity: '4', price: '100', cash: '100', seen };
	assertOk('position', await submitForm(api, `${path}?/savePosition`, position));
	await api.dispose();
	return path;
}

test('every page is listed', () => {
	const pages = readdirSync('src/routes', { recursive: true, encoding: 'utf8' })
		.filter((file) => /(^|\/)\+page\.svelte$/.test(file))
		.map((file) => `/${file.replace(/\/?\+page\.svelte$/, '')}`);
	expect(pages.length).toBeGreaterThan(20);
	expect(pages.sort()).toEqual(
		[...SHOWS_AMOUNTS, ...SHOWS_NONE_HERE, ...Object.keys(NOT_VISITED)].sort()
	);
});

test('no page writes an amount or the name once they are hidden', async ({ page, context }) => {
	test.setTimeout(120_000);
	const loan = `loan-${Date.now()}`;
	const db = openSqlite('e2e/.data/test.db');
	try {
		const loanPage = await createLoan(page, loan);
		const holdingPage = await createHolding(page, `${loan}-held`);
		// An account checked against a statement, whose page shows both balances.
		const day = '2026-01-01T00:00:00.000+00:00';
		db.prepare(
			`INSERT INTO Account (id, userId, name, currency, exponent, source, openingDate,
				openingBalanceCents, statementDate, statementBalanceCents, createdAt, updatedAt)
			SELECT ?, id, ?, 'EUR', 2, 'csv', ?, 100000, ?, 123456, ?, ? FROM User WHERE email = ?`
		).run(loan, loan, day, day, day, day, E2E_USER_EMAIL);
		// A payment due today: no other spec has seeded one yet, and an empty month writes no amount.
		const today = `${new Date().toISOString().slice(0, 10)}T00:00:00.000+00:00`;
		db.prepare(
			`INSERT INTO ScheduledTransaction (id, userId, label, direction, amountCents, currency,
				exponent, cadence, firstDate, createdAt, updatedAt)
			SELECT ?, id, ?, 'expense', 4321, 'EUR', 2, 'monthly', ?, ?, ? FROM User WHERE email = ?`
		).run(loan, loan, today, today, today, E2E_USER_EMAIL);
		db.prepare('UPDATE User SET firstName = ? WHERE email = ?').run(NAME, E2E_USER_EMAIL);
		// Two sides of one transfer, which `/transactions/transfers` proposes.
		db.prepare(
			`INSERT INTO Account (id, userId, name, currency, exponent, source, createdAt, updatedAt)
			SELECT ?, id, ?, 'EUR', 2, 'csv', ?, ? FROM User WHERE email = ?`
		).run(`${loan}-2`, `${loan}-2`, day, day, E2E_USER_EMAIL);
		for (const [accountId, type] of [
			[loan, 'expense'],
			[`${loan}-2`, 'income']
		]) {
			db.prepare(
				`INSERT INTO "Transaction" (id, categoryId, userId, accountId, date, label, amountCents, currency,
					exponent, type, source, createdAt, updatedAt)
				SELECT ?, (SELECT id FROM Category WHERE userId = User.id LIMIT 1), id, ?, ?, 'Transfer', 7654321, 'EUR', 2, ?, 'csv', ?, ? FROM User WHERE email = ?`
			).run(`${loan}-${type}`, accountId, day, type, day, day, E2E_USER_EMAIL);
		}
		const routes = [...SHOWS_AMOUNTS, loanPage, holdingPage, `/settings/accounts/${loan}`];

		// The detector first, on the pages as they are: one that finds nothing there proves nothing below.
		for (const route of routes) {
			const html = written(await (await page.request.get(route)).text());
			expect(html.match(AMOUNT) ?? [], `${route}, shown`).not.toEqual([]);
			await page.goto(route);
			expect(await amountsOn(page), `${route}, shown`).not.toEqual([]);
			expect(html.match(IDENTITY), `${route}, shown`).toContain(NAME);
			expect(await identityOn(page), `${route}, shown`).toContain(NAME);
		}

		await context.addCookies([{ name: 'bp-amounts', value: 'hidden', url: E2E_BASE_URL }]);
		for (const route of [...routes, ...SHOWS_NONE_HERE, '/settings?view=account']) {
			const response = await page.request.get(route);
			expect([response.status(), new URL(response.url()).pathname]).toEqual([
				200,
				route.split('?')[0]
			]);
			const html = written(await response.text());
			expect(html.match(AMOUNT) ?? [], `${route}, server`).toEqual([]);
			expect(html.match(IDENTITY) ?? [], `${route}, server`).toEqual([]);
			await page.goto(route);
			expect(await amountsOn(page), `${route}, browser`).toEqual([]);
			expect(await identityOn(page), `${route}, browser`).toEqual([]);
		}
	} finally {
		db.prepare('UPDATE User SET firstName = NULL WHERE email = ?').run(E2E_USER_EMAIL);
		// The other specs count the accounts and the payments of these pages.
		db.prepare('DELETE FROM NetWorthAccount WHERE name LIKE ?').run(`${loan}%`);
		db.prepare('DELETE FROM "Transaction" WHERE label = ? AND accountId LIKE ?').run(
			'Transfer',
			`${loan}%`
		);
		db.prepare('DELETE FROM Account WHERE id LIKE ?').run(`${loan}%`);
		db.prepare('DELETE FROM ScheduledTransaction WHERE id = ?').run(loan);
		db.close();
	}
});

for (const width of [390, 1280]) {
	test(`the button hides at once, and the choice outlives the page, at ${width}`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 844 });
		await page.goto('/');
		await page.getByRole('button', { name: m.nav_discreet_mode() }).click();
		await expect.poll(() => amountsOn(page)).toEqual([]);

		await page.goto('/budgets');
		expect(await amountsOn(page)).toEqual([]);
		await page.getByRole('button', { name: m.nav_discreet_mode() }).press('Enter');
		await expect.poll(() => amountsOn(page)).not.toEqual([]);
		await page.reload();
		expect(await amountsOn(page)).not.toEqual([]);
	});
}

test('an export is the same file, hidden or shown', async ({ page, context }) => {
	const download = async () => {
		const response = await page.request.get('/transactions/export');
		expect(response.status()).toBe(200);
		return response.text();
	};
	const shown = await download();
	expect(shown).toMatch(/\d/);
	await context.addCookies([{ name: 'bp-amounts', value: 'hidden', url: E2E_BASE_URL }]);
	expect(await download()).toBe(shown);
});
