import type { Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

// #1881: a page change whose data cannot be fetched keeps the page, and ends by itself.

const retrying = (page: Page) => page.getByText(m.connection_lost_retrying());
const press = (page: Page, href: string) =>
	page.locator(`a[href="${href}"]:visible`).first().click();
const title = (page: Page) => page.locator('h1').first();

test('the page stays on screen, then the next one opens by itself', async ({ page, context }) => {
	await page.goto('/budgets');
	const before = await title(page).innerText();
	await context.setOffline(true);
	await press(page, '/rules');
	await expect(retrying(page)).toBeVisible();
	await expect(title(page)).toHaveText(before);
	await expect(page).toHaveURL(/\/budgets$/);

	await context.setOffline(false);
	await expect(page).toHaveURL(/\/rules$/);
	await expect(title(page)).not.toHaveText(before);
	await expect(retrying(page)).toBeHidden();
});

test('another link pressed meanwhile replaces the one waiting', async ({ page, context }) => {
	await page.goto('/budgets');
	const loads: string[] = [];
	page.on('framenavigated', (frame) => loads.push(frame.url()));
	await context.setOffline(true);
	await press(page, '/rules');
	await expect(retrying(page)).toBeVisible();
	await press(page, '/transactions');
	await context.setOffline(false);
	await expect(page).toHaveURL(/\/transactions$/);
	await page.waitForTimeout(3500);
	await expect(page).toHaveURL(/\/transactions$/);
	expect(loads.filter((url) => url.endsWith('/rules'))).toEqual([]);
});

test('a filter pressed with no connection leaves the list on screen', async ({ page, context }) => {
	await page.goto('/transactions');
	const content = await page.locator('main').innerText();
	await context.setOffline(true);
	await page.locator('main a[role="tab"][aria-selected="false"]:visible').first().click();
	await expect(retrying(page)).toBeVisible();
	expect(await page.locator('main').innerText()).toBe(content);
});

test('Back with no connection stays, then goes back', async ({ page, context }) => {
	await page.goto('/budgets');
	await press(page, '/transactions');
	await expect(page).toHaveURL(/\/transactions$/);
	const before = await title(page).innerText();
	await context.setOffline(true);
	await page.evaluate(() => history.back());
	await expect(retrying(page)).toBeVisible();
	await expect(title(page)).toHaveText(before);
	// A form posts to the address shown: it has to be the one of the page on screen.
	await expect(page).toHaveURL(/\/transactions$/);
	await context.setOffline(false);
	await expect(retrying(page)).toBeHidden();
	await expect(title(page)).not.toHaveText(before);
	await expect(page).toHaveURL(/\/budgets$/);
});

for (const way of ['link', 'back'] as const) {
	test(`typing in the page while the next one waits keeps it (${way})`, async ({
		page,
		context
	}) => {
		await page.goto('/budgets');
		await press(page, '/');
		await expect(page).toHaveURL(/:\d+\/$/);
		await page.getByRole('button', { name: m.dashboard_manual_entry() }).first().click();
		const field = page.getByRole('dialog').locator('input[name="label"]');
		await expect(field).toBeVisible();
		await context.setOffline(true);
		// The dialog covers the links, not the keyboard shortcuts of the browser.
		if (way === 'back') await page.evaluate(() => history.back());
		else await page.locator('a[href="/rules"]').first().dispatchEvent('click');
		await expect(retrying(page)).toBeVisible();

		await field.pressSequentially('KINO NOVA');
		await expect(retrying(page)).toBeHidden();
		await context.setOffline(false);
		await page.waitForTimeout(3500);
		await expect(page).toHaveURL(/:\d+\/$/);
		await expect(field).toHaveValue('KINO NOVA');
		await expect(field).toBeFocused();

		if (way === 'back') await page.evaluate(() => history.back());
		else await page.locator('a[href="/rules"]').first().dispatchEvent('click');
		await expect(page).toHaveURL(way === 'back' ? /\/budgets$/ : /\/rules$/);
	});
}

test('Back, then a link, then an action: the page and its address stay', async ({
	page,
	context
}) => {
	await page.goto('/budgets');
	await press(page, '/');
	await expect(page).toHaveURL(/:\d+\/$/);
	await context.setOffline(true);
	await page.evaluate(() => history.back());
	await expect(retrying(page)).toBeVisible();
	await press(page, '/rules');
	await expect(retrying(page)).toBeVisible();
	await page.getByRole('button', { name: m.dashboard_manual_entry() }).first().click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await expect(retrying(page)).toBeHidden();
	await context.setOffline(false);
	await page.waitForTimeout(3500);
	await expect(page).toHaveURL(/:\d+\/$/);
	await expect(page.getByRole('dialog')).toBeVisible();
});

test('the question about unsaved work comes back each time', async ({ page, context }) => {
	await page.goto('/transactions');
	await page
		.getByRole('link', { name: /Carrefour Market/ })
		.first()
		.click();
	await page.getByRole('button', { name: m.splits_entry_action() }).first().click();
	const field = page
		.locator('form[action*="/saveSplits"] input[inputmode="decimal"]:visible')
		.first();
	await field.fill('12,90');
	const discard = page.getByRole('button', { name: m.transactions_unsaved_discard() });
	await context.setOffline(true);
	await press(page, '/rules');
	await discard.click();
	await expect(retrying(page)).toBeVisible();
	await expect(discard).toBeHidden();

	await field.fill('13,90');
	await expect(retrying(page)).toBeHidden();
	await context.setOffline(false);
	await press(page, '/rules');
	await expect(discard).toBeVisible();
	await expect(field).toHaveValue('13,90');
	await discard.click();
	await expect(page).toHaveURL(/\/rules$/);
});

/** Holds the data of the pages opened until told to drop the connection. */
const holdData = async (page: Page) => {
	let cut = () => {};
	const dropped = new Promise<void>((resolve) => (cut = resolve));
	const lose = async (route: Route) => {
		await dropped;
		await route.abort('internetdisconnected');
	};
	await page.route(/__data\.json|version\.json/, lose);
	return { cut, restore: () => page.unroute(/__data\.json|version\.json/, lose) };
};

for (const then of ['back', 'link'] as const) {
	test(`Back, then ${then} before the cut shows: the page stays, the history too`, async ({
		page
	}) => {
		await page.goto('/budgets');
		await press(page, '/rules');
		await expect(page).toHaveURL(/\/rules$/);
		await press(page, '/transactions');
		await expect(page).toHaveURL(/\/transactions$/);
		const before = await title(page).innerText();
		const data = await holdData(page);
		await page.evaluate(() => history.back());
		await expect(page).toHaveURL(/\/rules$/);
		if (then === 'back') await page.evaluate(() => history.back());
		else await press(page, '/reports');
		await page.waitForTimeout(300);
		data.cut();
		await expect(retrying(page)).toBeVisible();
		await expect(page).toHaveURL(/\/transactions$/);
		await expect(title(page)).toHaveText(before);

		await data.restore();
		await expect(page).toHaveURL(then === 'back' ? /\/budgets$/ : /\/reports$/);
		if (then === 'back') return;
		await page.evaluate(() => history.back());
		await expect(page).toHaveURL(/\/transactions$/);
		await page.evaluate(() => history.back());
		await expect(page).toHaveURL(/\/rules$/);
	});
}

test('the link of the page on screen keeps what it shows', async ({ page, context }) => {
	await page.goto('/');
	// Drawn again, the link would lose the mark.
	const kept = page.locator('main a[data-kept]');
	await page
		.locator('main a[href^="/transactions"]:visible')
		.last()
		.evaluate((link) => link.setAttribute('data-kept', ''));
	await context.setOffline(true);
	await press(page, '/');
	await expect(retrying(page)).toBeVisible();
	await expect(kept).toBeVisible();
	await context.setOffline(false);
	await expect(retrying(page)).toBeHidden();
	await expect(kept).toBeVisible();
	await expect(page).toHaveURL(/:\d+\/$/);
});

test('typing while the next page is on its way at last keeps this one', async ({
	page,
	context
}) => {
	await page.goto('/');
	await page.getByRole('button', { name: m.dashboard_manual_entry() }).first().click();
	const field = page.getByRole('dialog').locator('input[name="label"]');
	await context.setOffline(true);
	await page.locator('a[href="/rules"]').first().dispatchEvent('click');
	await expect(retrying(page)).toBeVisible();
	let asked = () => {};
	const reading = new Promise<void>((resolve) => (asked = resolve));
	await page.route(/rules\/__data\.json/, async (route) => {
		asked();
		await new Promise((resolve) => setTimeout(resolve, 2_000));
		await route.continue();
	});
	await context.setOffline(false);
	await reading;
	const refreshed: string[] = [];
	page.on('request', (r) => r.url().includes('__data.json') && refreshed.push(r.url()));
	await field.pressSequentially('KINO NOVA');
	await expect(retrying(page)).toBeHidden();
	await page.waitForTimeout(3_000);
	await expect(page).toHaveURL(/:\d+\/$/);
	await expect(field).toHaveValue('KINO NOVA');
	await expect(field).toBeFocused();
	// A refresh would put back what the member has changed on the page.
	expect(refreshed).toEqual([]);
});

/** What a proxy answers while the server behind it restarts. The browser itself stays online. */
const stopServer = async (page: Page) => {
	const down = (route: Route) =>
		route.fulfill({ status: 502, body: '<h1>Bad gateway</h1>', contentType: 'text/html' });
	await page.route('**/*', down);
	return () => page.unroute('**/*', down);
};

test('a proxy that answers for a stopped server does not replace the page', async ({ page }) => {
	await page.goto('/budgets');
	const start = await stopServer(page);
	await press(page, '/rules');
	await expect(retrying(page)).toBeVisible();
	await expect(page).toHaveURL(/\/budgets$/);
	await start();
	await expect(page).toHaveURL(/\/rules$/);
});

test('after three minutes it stops and offers to retry', async ({ page }) => {
	await page.clock.install();
	await page.goto('/budgets');
	const start = await stopServer(page);
	await press(page, '/rules');
	for (let i = 0; i < 65; i += 1) await page.clock.runFor(3_000);
	const retry = page.getByRole('button', { name: m.common_retry() });
	await expect(retry).toBeVisible();
	await expect(retrying(page)).toBeHidden();
	await expect(page).toHaveURL(/\/budgets$/);
	await start();
	await retry.click();
	await expect(page).toHaveURL(/\/rules$/);
});

// What a browser does that never asks twice for a script it failed to load.
test('a page whose script stays missing is loaded in full', async ({ page }) => {
	await page.goto('/budgets');
	const loaded: string[] = [];
	page.on('request', (r) => r.isNavigationRequest() && loaded.push(new URL(r.url()).pathname));
	let blocked = 0;
	await page.route('**/_app/immutable/nodes/*.js', (route) => {
		blocked += 1;
		return route.abort();
	});
	await press(page, '/rules');
	await expect(page).toHaveURL(/\/rules$/);
	expect(blocked).toBeGreaterThan(0);
	expect(loaded).toEqual(['/rules']);
	await expect(title(page)).toBeVisible();
});
