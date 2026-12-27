import { createServer, type Server } from 'node:http';
import { chromium, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { fakeBrowser } from '../src/lib/testing/fakeBrowser';
import { expect, test } from './fixtures';
import {
	bootOwnInstance,
	expectAction,
	OWNER_PASSWORD,
	registerOwner,
	type OwnInstance
} from './support/ownInstance';

/**
 * Alerts as notifications of the browser, as a journey (#1734): one press, a test, then what the
 * running server sends by itself. The service worker, the encryption and the server are the real ones.
 * Only the browser's push service is this file, because a real one is on the internet: it takes what
 * the server sends, opens it with the browser's key and hands it to the worker as Chromium would.
 */
test.describe.configure({ retries: 0 });

const OWNER = 'alert-browser-owner@budgetpilot.test';
const PORT = 4192;

interface Received {
	path?: string;
	authorization?: string;
	ttl?: string;
	body: Buffer;
}
const received: Received[] = [];
let answer = 201;
let service: Server;
let origin: string;
let instance: OwnInstance | undefined;
let client: APIRequestContext | undefined;

test.beforeAll(async () => {
	service = createServer((request, response) => {
		const chunks: Buffer[] = [];
		request.on('data', (chunk: Buffer) => chunks.push(chunk));
		request.on('end', () => {
			const { authorization, ttl } = request.headers;
			received.push({
				path: request.url,
				authorization,
				ttl: ttl as string,
				body: Buffer.concat(chunks)
			});
			response.writeHead(answer).end();
		});
	});
	await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
	origin = `http://127.0.0.1:${(service.address() as { port: number }).port}`;
	instance = await bootOwnInstance({
		name: 'alert-browser',
		port: PORT,
		env: { BP_ALERT_BROWSER_ORIGINS: origin }
	});
	client = await registerOwner(instance, OWNER);
});

test.afterAll(async () => {
	await client?.dispose();
	await instance?.stop();
	await new Promise((resolve) => service?.close(resolve));
});

/** The one thing a browser asks its push service for: a subscription, kept until it is given up. */
async function standInForPushService(context: BrowserContext, subscription: string) {
	await context.addInitScript((given: string) => {
		const KEY = 'stand-in-subscribed';
		const held = {
			toJSON: () => JSON.parse(given),
			unsubscribe: async () => {
				localStorage.removeItem(KEY);
				return true;
			}
		} as unknown as PushSubscription;
		PushManager.prototype.getSubscription = async () => (localStorage.getItem(KEY) ? held : null);
		PushManager.prototype.subscribe = async (options) => {
			if (!options?.userVisibleOnly || typeof options.applicationServerKey !== 'string')
				throw new Error('not what the app has to ask for');
			localStorage.setItem(KEY, '1');
			return held;
		};
	}, subscription);
}

/** Hands one message to the page's service worker and reads the notifications it then shows. */
async function deliver(page: Page, message: object) {
	const cdp = await page.context().newCDPSession(page);
	const id = new Promise<string>((resolve) =>
		cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
			const own = registrations.find(({ scopeURL }) => scopeURL === `${instance!.baseUrl}/`);
			if (own) resolve(own.registrationId);
		})
	);
	await cdp.send('ServiceWorker.enable');
	await cdp.send('ServiceWorker.deliverPushMessage', {
		origin: instance!.baseUrl,
		registrationId: await id,
		data: JSON.stringify(message)
	});
	// Left open: Chromium drops a message still on its way when the session that sent it closes.
}
const shown = (page: Page) =>
	page.evaluate(async () => {
		const notifications = await (await navigator.serviceWorker.ready).getNotifications();
		return notifications.map(({ title, body }) => ({ title, body }));
	});

test('one press turns this browser on, and a restart sends it what is new', async () => {
	// The full browser: the headless shell Playwright starts by default refuses every notification.
	const browser = await chromium.launch({ channel: 'chromium' });
	const phone = fakeBrowser(`${origin}/send/probe`);
	const context = await browser.newContext({ baseURL: instance!.baseUrl, locale: 'en-US' });
	await context.grantPermissions(['notifications']);
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: instance!.baseUrl }]);
	await standInForPushService(context, phone.subscription);
	const page = await context.newPage();
	await page.goto('/login');
	await page.locator('input[name="email"]').fill(OWNER);
	await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
	await page.locator('form button[type="submit"]').first().click();
	await page.waitForURL((url) => !url.pathname.startsWith('/login'));

	await page.goto('/settings/alerts');
	await page.waitForLoadState('networkidle');
	const workers = () =>
		page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
	// Nothing is installed on a visit, only on the press.
	expect(await workers()).toBe(0);
	const here = page.getByRole('switch', { name: 'On this device' });
	await page.getByRole('button', { name: 'Turn on' }).click();
	await expect(here).toBeChecked();
	await expect(here).toBeFocused();
	expect(await workers()).toBe(1);
	expect(received).toMatchObject([{ path: '/send/probe', ttl: '86400' }]);
	expect(received[0].authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
	const greeting = phone.open(received[0].body);
	expect(greeting).toEqual({ title: 'BudgetPilot', body: 'Alerts will show up here.' });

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
	await expect.poll(() => received.length).toBe(2);
	const alert = phone.open(received[1].body);
	expect(alert).toEqual({ title: 'BudgetPilot', body: '1 new alert' });

	await deliver(page, alert);
	await expect.poll(() => shown(page)).toEqual([alert]);
	// The worker keeps no page and no figure (#1191).
	expect(await page.evaluate(() => caches.keys())).toEqual([]);

	await page.goto('/settings/alerts');
	await page.waitForLoadState('networkidle');
	await here.click();
	const turnOn = page.getByRole('button', { name: 'Turn on' });
	await expect(turnOn).toBeFocused();
	await page.reload();
	await expect(turnOn).toBeVisible();

	// A push service that refuses the test leaves it off.
	answer = 403;
	await turnOn.click();
	await expect(page.getByRole('alert')).toHaveText(/refused the test/);
	await expect(here).toBeHidden();
	answer = 201;

	// Signing out ends it for the browser, whoever signs in next.
	await turnOn.click();
	await expect(here).toBeChecked();
	expect((await context.cookies()).map(({ name }) => name)).toContain('bp-alert-device');
	await page.evaluate(() => fetch('/logout', { method: 'POST', body: new URLSearchParams() }));
	expect((await context.cookies()).map(({ name }) => name)).not.toContain('bp-alert-device');
	await page.goto('/login');
	expect(await workers()).toBe(0);
	await browser.close();
});
