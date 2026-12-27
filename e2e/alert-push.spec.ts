import { createServer, type Server } from 'node:http';
import type { APIRequestContext } from '@playwright/test';
import { expect, test } from './fixtures';
import {
	bootOwnInstance,
	expectAction,
	OWNER_PASSWORD,
	registerOwner,
	type OwnInstance
} from './support/ownInstance';

/**
 * Alerts sent to a phone as a journey (#1458), against a push server that is this file: opening
 * the setup sends nothing, the test turns sending on, and the running server then sends by itself. What
 * only a real server shows is that last part: the sending is started by the boot, not by a request.
 */
test.describe.configure({ retries: 0 });

const NAME = 'alert-push';
const OWNER = 'alert-push-owner@budgetpilot.test';
// Not 4190, a port browsers and `fetch` refuse.
const PORT = 4191;

/** What the push server was sent, as ntfy reads it. */
const received: Array<{ topic: string; message: string }> = [];
let ntfy: Server;
let origin: string;
let instance: OwnInstance | undefined;
let client: APIRequestContext | undefined;

test.beforeAll(async () => {
	ntfy = createServer((request, response) => {
		let body = '';
		request.on('data', (chunk) => (body += chunk));
		request.on('end', () => {
			received.push(JSON.parse(body));
			response.end('{}');
		});
	});
	await new Promise<void>((resolve) => ntfy.listen(0, '127.0.0.1', resolve));
	const { port } = ntfy.address() as { port: number };
	origin = `http://127.0.0.1:${port}`;
	instance = await bootOwnInstance({
		name: NAME,
		port: PORT,
		env: { BP_ALERT_PUSH_ORIGINS: origin }
	});
	client = await registerOwner(instance, OWNER);
});

test.afterAll(async () => {
	await client?.dispose();
	await instance?.stop();
	await new Promise((resolve) => ntfy?.close(resolve));
});

test('a test turns sending on, and a restart sends what is new', async ({ browser }) => {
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
	const phone = page.getByRole('switch', { name: 'Through another app' });
	await page.getByRole('button', { name: 'Set up' }).click();
	// An address on any other host is refused before anything is called.
	const address = page.getByRole('textbox', { name: 'Service address' });
	const test = page.getByRole('button', { name: 'Send a test', exact: true });
	await address.fill('http://127.0.0.1:1/probe-topic');
	await test.click();
	await expect(
		page.getByText(/^http:\/\/127\.0\.0\.1:1 is not allowed on this server/)
	).toBeVisible();
	expect(received).toEqual([]);

	// One the server would call opens the dialog, and nothing leaves before the password.
	await address.fill(`${origin}/probe-topic`);
	await test.click();
	const dialog = page.getByRole('dialog', { name: /^Send alerts to 127\.0\.0\.1:\d+\?$/ });
	const password = dialog.getByLabel('Password', { exact: true });
	await expect(password).toBeFocused();
	await password.fill('not the password');
	await password.press('Enter');
	await expect(dialog.getByRole('alert')).toBeVisible();
	expect(received).toEqual([]);
	await password.fill(OWNER_PASSWORD);
	await password.press('Enter');
	await expect(dialog).toBeHidden();
	await expect(page.getByText(/^ntfy · 127\.0\.0\.1:/)).toBeVisible();
	await expect(test).toBeFocused();
	expect(received).toMatchObject([{ topic: 'probe-topic', message: 'Alerts will show up here.' }]);

	const details = page.getByRole('switch', { name: 'Alert details' });
	const saved = page.waitForResponse((response) => response.url().endsWith('?/pushDetails'));
	await details.click();
	await saved;
	await page.reload();
	await expect(phone).toBeChecked();
	await expect(details).toBeChecked();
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
	await expect
		.poll(() => received.slice(1))
		.toMatchObject([{ topic: 'probe-topic', message: 'Low balance: Everyday Probe' }]);

	await page.goto('/settings/alerts');
	await page.waitForLoadState('networkidle');
	await phone.click();
	await expect(details).toBeHidden();
	await page.reload();
	await expect(page.getByRole('button', { name: 'Set up' })).toBeVisible();
	await context.close();
});
