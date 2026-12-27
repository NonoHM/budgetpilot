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
 * The alerts as a journey (#1458): one switch turned on, the bell counts the alert on another page,
 * opening the inbox clears the count and leaves the alert there. What only a browser on a running
 * server shows is the last part: the page marks what it showed, and a link merely hovered does not.
 *
 * Its own instance, because an alert reads the real clock's month and shows on every page.
 */
test.describe.configure({ retries: 0 });

const NAME = 'alerts';
const OWNER = 'alerts-owner@budgetpilot.test';

let instance: OwnInstance | undefined;
let client: APIRequestContext | undefined;

test.beforeAll(async () => {
	instance = await bootOwnInstance({ name: NAME, port: 4189 });
	client = await registerOwner(instance, OWNER);
	const account = await client.post('/net-worth?/create', {
		form: { name: 'Everyday Probe', type: 'checking', balance: '80' }
	});
	await expectAction(account, 'success', 'the checking account');
});

test.afterAll(async () => {
	await client?.dispose();
	await instance?.stop();
});

test('an alert switched on is counted on the bell until the inbox is opened', async ({
	browser
}) => {
	const context = await browser.newContext({ baseURL: instance!.baseUrl, locale: 'en-US' });
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: instance!.baseUrl }]);
	const page = await context.newPage();
	await page.goto('/login');
	await page.locator('input[name="email"]').fill(OWNER);
	await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
	await page.locator('form button[type="submit"]').first().click();
	await page.waitForURL((url) => !url.pathname.startsWith('/login'));

	const bell = (name: string) => page.getByRole('link', { name, exact: true });
	await expect(bell('Alerts')).toBeVisible();

	await page.goto('/settings');
	await page.getByRole('main').getByRole('link', { name: 'Alerts' }).click();
	await expect(page).toHaveURL(/\/settings\/alerts$/);
	await page.waitForLoadState('networkidle');
	await page.getByRole('switch', { name: 'Low balance' }).click();
	// The lowest balance known is today's, so the proposed amount does not alert by itself.
	const amount = page.getByLabel('Minimum balance');
	await expect(amount).toHaveValue('80.00');
	// The save's answer leaves the focus where the member is, or what they type next is lost.
	await expect(page.getByText('Saved', { exact: true })).toBeVisible();
	await expect(page.getByRole('switch', { name: 'Low balance' })).toBeFocused();
	// An amount it cannot read is said there, and loses no other change, even pressed at once.
	await amount.fill('');
	await page.getByRole('switch', { name: 'Budget limit' }).click();
	// Changes made during a save go out together after it, so the reload waits for that last one.
	const lastSave = page.waitForResponse(
		(r) => r.url().endsWith('?/save') && !r.request().postData()?.includes('weeklyDigest')
	);
	await page.getByRole('switch', { name: 'Weekly summary' }).click();
	await lastSave;
	await expect(page.getByText(/^Enter an amount, up to/)).toBeVisible();
	await page.reload();
	await expect(page.getByRole('switch', { name: 'Budget limit' })).toBeChecked();
	await expect(page.getByRole('switch', { name: 'Weekly summary' })).not.toBeChecked();
	await expect(amount).toHaveValue('80.00');
	await amount.fill('100');
	await amount.press('Tab');
	await expect(bell('Alerts, 1 new')).toBeVisible();

	await page.goto('/budgets');
	const preloaded = page.waitForResponse((r) => new URL(r.url()).pathname.startsWith('/alerts/'));
	await bell('Alerts, 1 new').hover();
	await preloaded;
	await page.reload();
	await expect(bell('Alerts, 1 new')).toBeVisible();

	await bell('Alerts, 1 new').click();
	const alert = page.getByRole('main').getByRole('link', { name: /Low balance: Everyday Probe/ });
	await expect(alert).toContainText('New');
	await expect(bell('Alerts')).toBeVisible();
	await page.reload();
	await expect(alert).toBeVisible();
	await expect(alert).not.toContainText('New');
	await alert.click();
	await expect(page).toHaveURL(/\/net-worth$/);
	await context.close();
});
