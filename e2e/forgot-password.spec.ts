import type { APIRequestContext } from '@playwright/test';
import { startSmtpServer, type SmtpServer } from '../src/lib/server/mail/smtpServer.testing';
import { expect, test } from './fixtures';
import {
	bootOwnInstance,
	OWNER_PASSWORD,
	registerOwner,
	type OwnInstance
} from './support/ownInstance';

/**
 * A forgotten password (#2029) as a journey: the link on the sign-in page, the mail, the new
 * password, and what the server never learns of the token from an address.
 */
test.describe.configure({ retries: 0 });

const NAME = 'forgot-password';
const OWNER = 'forgot-password-owner@budgetpilot.test';
const NEW_PASSWORD = 'AnotherPassw0rd-2029!';

let smtp: SmtpServer;
let instance: OwnInstance | undefined;
let owner: APIRequestContext | undefined;

const text = (message: string) =>
	message
		.replace(/=\r?\n/g, '')
		.replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
const linkIn = (message: string) => /http\S+\/reset-password#\S+/.exec(text(message))?.[0] ?? '';

test.beforeAll(async () => {
	smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
	instance = await bootOwnInstance({
		name: NAME,
		port: 4197,
		env: {
			BP_SMTP_HOST: '127.0.0.1',
			BP_SMTP_PORT: String(smtp.port),
			BP_SMTP_SECURITY: 'off',
			BP_SMTP_FROM: 'budget@budgetpilot.test'
		}
	});
	owner = await registerOwner(instance, OWNER);
});

test.afterAll(async () => {
	await owner?.dispose();
	await instance?.stop();
	await smtp?.close();
});

test('a link by mail opens the account again, once', async ({ browser }) => {
	const context = await browser.newContext({ baseURL: instance!.baseUrl, locale: 'en-US' });
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: instance!.baseUrl }]);
	const page = await context.newPage();
	const addresses: string[] = [];
	page.on('request', (request) => addresses.push(request.url()));

	const ask = async (email: string) => {
		await page.goto('/login');
		await page.getByRole('link', { name: 'Forgot password?' }).click();
		await page.waitForLoadState('networkidle');
		await page.getByRole('textbox', { name: 'Email' }).fill(email);
		await page.getByRole('button', { name: 'Get a link' }).click();
		await expect(page.getByRole('status')).toContainText(email);
	};
	await ask('nobody@budgetpilot.test');
	await ask(OWNER);
	await expect.poll(() => smtp.messages.length).toBe(1);
	const link = linkIn(smtp.messages[0]);
	const token = link.split('#')[1];

	await page.goto(link);
	await expect(page.getByText(OWNER)).toBeVisible();
	await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
	await page.getByLabel('Confirm', { exact: true }).fill(NEW_PASSWORD);
	await page.getByRole('button', { name: 'Change password' }).click();
	await page.waitForURL('**/login?notice=password_reset');
	await expect.poll(() => smtp.messages.length).toBe(2);
	expect(linkIn(smtp.messages[1])).toBe('');

	// The session opened before the reset has ended, and so has the link.
	const before = await owner!.get('/settings', { maxRedirects: 0 });
	expect(before.headers()['location']).toMatch(/^\/login/);
	await page.goto('/login');
	await page.goto(link);
	await expect(page.getByRole('link', { name: 'Get a new link' })).toBeVisible();

	const signIn = async (password: string) => {
		await page.goto('/login');
		await page.locator('input[name="email"]').fill(OWNER);
		await page.locator('input[name="password"]').fill(password);
		await page.locator('form button[type="submit"]').first().click();
	};
	await signIn(OWNER_PASSWORD);
	await expect(page.getByRole('alert')).toBeVisible();
	await signIn(NEW_PASSWORD);
	await page.waitForURL((url) => !url.pathname.startsWith('/login'));

	expect(token).not.toBe('');
	expect(addresses.filter((address) => address.split('#')[0].includes(token))).toEqual([]);
	expect(instance!.log()).not.toContain(token);
	await context.close();
});
