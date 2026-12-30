import type { APIRequestContext } from '@playwright/test';
import { startSmtpServer, type SmtpServer } from '../src/lib/server/mail/smtpServer.testing';
import { expect, test } from './fixtures';
import {
	bootOwnInstance,
	expectAction,
	OWNER_PASSWORD,
	registerOwner,
	type OwnInstance
} from './support/ownInstance';

/**
 * Alerts by mail as a journey (#1735), against a mail server that is this file: one press sends a
 * code, the code still has its field after a reload, and the running server then sends by itself.
 */
test.describe.configure({ retries: 0 });

const NAME = 'alert-mail';
const OWNER = 'alert-mail-owner@budgetpilot.test';
const OTHER = 'alert-mail-other@budgetpilot.test';
const PORT = 4196;

let smtp: SmtpServer;
let instance: OwnInstance | undefined;
let client: APIRequestContext | undefined;

/** The lines a mail holds, read back from the encodings a mail travels in. */
const lines = (message: string) =>
	message
		.replace(/=\r?\n/g, '')
		.replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
const codeOf = (message = '') => /Code: (\d{6})/.exec(lines(message))?.[1] ?? '';
const recipients = () =>
	smtp.commands.flatMap(({ line }) => /^RCPT TO:<(.+)>/.exec(line)?.[1] ?? []);

test.beforeAll(async () => {
	smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
	instance = await bootOwnInstance({
		name: NAME,
		port: PORT,
		env: {
			BP_SMTP_HOST: '127.0.0.1',
			BP_SMTP_PORT: String(smtp.port),
			BP_SMTP_SECURITY: 'off',
			BP_SMTP_FROM: 'budget@budgetpilot.test'
		}
	});
	client = await registerOwner(instance, OWNER);
});

test.afterAll(async () => {
	await client?.dispose();
	await instance?.stop();
	await smtp?.close();
});

test('a code turns sending on, and a restart sends what is new', async ({ browser }) => {
	const context = await browser.newContext({ baseURL: instance!.baseUrl, locale: 'en-US' });
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: instance!.baseUrl }]);
	const page = await context.newPage();
	await page.goto('/login');
	await page.locator('input[name="email"]').fill(OWNER);
	await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
	await page.locator('form button[type="submit"]').first().click();
	await page.waitForURL((url) => !url.pathname.startsWith('/login'));

	await page.goto('/settings/alerts');
	await page.waitForLoadState('networkidle');
	const row = page.locator('form[action="?/mailCode"]').first();
	const code = page.getByLabel('Code received');
	const toggle = page.getByRole('switch', { name: 'By email' });
	await row.getByRole('button', { name: 'Turn on' }).click();
	await expect(code).toBeFocused();
	expect(recipients()).toEqual([OWNER]);
	const first = codeOf(smtp.messages[0]);

	// Gone to read the mail, a phone may load the page again.
	await page.reload();
	await page.waitForLoadState('networkidle');
	await code.fill(first === '000000' ? '111111' : '000000');
	await code.press('Enter');
	await expect(row.getByRole('alert')).toHaveText('Wrong code.');
	await expect(toggle).toBeHidden();
	await code.fill(first);
	await code.press('Enter');
	await expect(toggle).toBeChecked();
	await expect(toggle).toBeFocused();
	await expect(row.getByText(OWNER)).toBeVisible();

	// Another address: nothing leaves before the password, nor is it used before its own code.
	await row.getByRole('button', { name: 'Change address' }).click();
	await page.getByLabel('Email address').fill(OTHER);
	await row.getByRole('button', { name: 'Get a code' }).click();
	const dialog = page.getByRole('dialog', { name: `Send alerts to ${OTHER}?` });
	await expect(dialog.getByLabel('Password', { exact: true })).toBeFocused();
	expect(recipients()).toEqual([OWNER]);
	await dialog.getByLabel('Password', { exact: true }).fill(OWNER_PASSWORD);
	await dialog.getByLabel('Password', { exact: true }).press('Enter');
	await expect(code).toBeFocused();
	expect(recipients()).toEqual([OWNER, OTHER]);
	await row.getByRole('button', { name: 'Cancel' }).click();
	await expect(row.getByText(OWNER)).toBeVisible();

	const details = page.getByRole('switch', { name: 'Alert details' });
	const saved = page.waitForResponse((response) => response.url().endsWith('?/pushDetails'));
	await details.click();
	await saved;
	await page.getByRole('switch', { name: 'Low balance' }).click();
	const amount = page.getByLabel('Minimum balance');
	await amount.fill('100');
	await amount.press('Tab');
	await expect(page.getByText('Saved', { exact: true })).toBeVisible();
	const account = await client!.post('/net-worth?/create', {
		form: { name: 'Everyday Probe', type: 'checking', balance: '80' }
	});
	await expectAction(account, 'success', 'the checking account');
	await instance!.restart();
	await expect.poll(() => smtp.messages.length).toBe(3);
	expect(recipients()).toEqual([OWNER, OTHER, OWNER]);
	expect(lines(smtp.messages[2])).toContain('Low balance: Everyday Probe');

	await page.goto('/settings/alerts');
	await page.waitForLoadState('networkidle');
	await toggle.click();
	await expect(details).toBeHidden();
	await expect(row.getByRole('button', { name: 'Turn on' })).toBeFocused();
	await context.close();
});
