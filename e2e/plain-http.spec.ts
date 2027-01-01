import { chromium } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { E2E_LOCALE, E2E_PORT } from './config';
import { expect, test } from './fixtures';
import * as m from '../src/lib/paraglide/messages';

/**
 * The app over plain HTTP at the machine's own address, as « Reaching it from another device » in
 * docs/getting-started.md sets it up (#2014). Browsers leave out part of their API there
 * (`crypto.randomUUID`, `crypto.subtle`, the clipboard), and nowhere on localhost, where every other
 * spec runs. The address is the one of that page, answered by this suite's server.
 */
const LAN_HOST = '192.168.1.42';
const LAN_URL = `http://${LAN_HOST}:${E2E_PORT}`;

// Every page a member reaches with no id in its address. The lint rule covers the others.
const PAGES = readdirSync('src/routes', { recursive: true, encoding: 'utf8' })
	.map((file) => file.replaceAll('\\', '/'))
	.filter((file) => /(^|\/)\+page\.svelte$/.test(file) && !/\[|^admin/.test(file))
	.map((file) => `/${file.replace(/\/?\+page\.svelte$/, '')}`)
	.sort();

test('every page runs at a LAN address over plain HTTP', async ({ context }) => {
	test.setTimeout(120_000);
	expect(PAGES).toContain('/');
	const signedIn = (await context.cookies()).map(({ name, value }) => ({
		name,
		value,
		url: LAN_URL
	}));

	const browser = await chromium.launch({
		// `localhost`, not 127.0.0.1: the server listens on ::1 alone where the machine has IPv6.
		args: [`--host-resolver-rules=MAP ${LAN_HOST} localhost`]
	});
	try {
		const lan = await browser.newContext({ baseURL: LAN_URL, locale: E2E_LOCALE });
		await lan.addCookies(signedIn);
		const failures: string[] = [];
		const page = await lan.newPage();
		page.on('pageerror', (error) => failures.push(`${page.url()} ${error.message}`));
		page.on('console', (message) => {
			if (/TypeError|ReferenceError/.test(message.text()))
				failures.push(`${page.url()} ${message.text().split('\n')[0]}`);
		});

		for (const path of PAGES) {
			await page.goto(path, { waitUntil: 'networkidle' });
			// On localhost this spec would prove nothing.
			expect(await page.evaluate(() => isSecureContext)).toBe(false);
		}
		expect(failures).toEqual([]);

		// The scripts answer: the dialog of a new entry opens, under its own title.
		await page.goto('/transactions/new', { waitUntil: 'networkidle' });
		const dialog = page.getByRole('dialog', { name: m.dashboard_manual_modal_title() });
		await expect(dialog).toBeVisible();

		// The one page before sign-in, which sends a signed-in member away.
		await lan.clearCookies({ name: /session/i });
		await page.goto('/login', { waitUntil: 'networkidle' });
		await expect(page).toHaveURL(/\/login$/);
		expect(failures).toEqual([]);
	} finally {
		await browser.close();
	}
});
