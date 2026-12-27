import { chromium, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { E2E_BASE_URL, E2E_LOCALE } from './config';
import { E2E_USER_EMAIL, E2E_USER_PASSWORD } from './seed';
import * as m from '../src/lib/paraglide/messages';

/**
 * The installed app (#1191): Chromium's own verdict on whether it can be installed, its shortcut, and
 * what sign-out leaves in the browser. Each test signs itself in, because sign-out ends the session
 * it runs on.
 */
test.use({ storageState: { cookies: [], origins: [] } });

const dialog = (page: Page) => page.getByRole('dialog', { name: m.dashboard_manual_modal_title() });

async function submitSignIn(page: Page) {
	await page.getByLabel(m.login_email_label()).fill(E2E_USER_EMAIL);
	await page
		.getByRole('textbox', { name: m.login_password_label(), exact: false })
		.fill(E2E_USER_PASSWORD);
	await page.getByRole('button', { name: m.login_submit() }).click();
	await expect(page).not.toHaveURL(/\/login/);
}

/** The status bar colour this page asks for, beside the ground it actually paints. */
async function barAndGround(page: Page) {
	return page.evaluate(() => {
		const rgb = (color: string) => {
			const canvas = new OffscreenCanvas(1, 1).getContext('2d')!;
			canvas.fillStyle = color;
			canvas.fillRect(0, 0, 1, 1);
			return [...canvas.getImageData(0, 0, 1, 1).data].join();
		};
		const live = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].filter(
			(meta) => matchMedia(meta.media).matches
		);
		return {
			bar: live.map((meta) => rgb(meta.content)),
			ground: [rgb(getComputedStyle(document.body).backgroundColor)]
		};
	});
}

async function signOut(page: Page) {
	await page.getByRole('button', { name: m.account_menu_trigger_aria() }).click();
	await page.getByRole('menuitem', { name: m.account_menu_logout() }).click();
	await expect(page).toHaveURL(/\/login$/);
}

/**
 * Playwright's default browser is the headless shell, which has no installer and always answers that
 * nothing prevents an install, and it runs with the back/forward cache off. This is the full browser,
 * with the cache on, as a member has it.
 */
async function withFullBrowser(run: (page: Page) => Promise<void>) {
	const browser = await chromium.launch({
		channel: 'chromium',
		ignoreDefaultArgs: ['--disable-back-forward-cache']
	});
	try {
		const page = await browser.newPage({ baseURL: E2E_BASE_URL });
		await page
			.context()
			.addCookies([{ name: 'PARAGLIDE_LOCALE', value: E2E_LOCALE, url: E2E_BASE_URL }]);
		await run(page);
	} finally {
		await browser.close();
	}
}

test('Chromium can install the app, with no service worker', async () => {
	await withFullBrowser(async (page) => {
		await page.goto('/login', { waitUntil: 'networkidle' });
		const cdp = await page.context().newCDPSession(page);
		const { url, errors } = await cdp.send('Page.getAppManifest');
		expect(errors).toEqual([]);
		expect(url).toBe(`${E2E_BASE_URL}/manifest.${E2E_LOCALE}.webmanifest`);
		const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
		// The one reason left is the test's own: Chromium refuses every install in a private window.
		expect(installabilityErrors.map((error) => error.errorId)).toEqual(['in-incognito']);
		const workers = await page.evaluate(async () =>
			(await navigator.serviceWorker.getRegistrations()).map((worker) => worker.scope)
		);
		expect(workers).toEqual([]);
	});
});

test('the shortcut opens the entry dialog, through a sign-in when the session is over', async ({
	page
}) => {
	await page.goto('/transactions/new');
	await expect(page).toHaveURL(/\/login\?/);
	await submitSignIn(page);
	await expect(dialog(page)).toBeVisible();
	// The request is spent: a reload must not open the dialog again.
	await expect(page).toHaveURL(`${E2E_BASE_URL}/`);
	await page.reload();
	await page.waitForLoadState('networkidle');
	await expect(dialog(page)).toBeHidden();
	// Back reaches the sign-in page, which sends a signed-in member on to the shortcut again.
	await page.goBack();
	await page.waitForLoadState('networkidle');
	await expect(page).toHaveURL(`${E2E_BASE_URL}/`);
	await expect(dialog(page)).toBeHidden();
});

test('after sign-out, Back shows no page of the member and the look stays', async ({
	page,
	context
}) => {
	await page.goto('/login');
	await submitSignIn(page);
	await page.goto('/transactions');
	await page.evaluate(() => localStorage.setItem('left-behind', '1'));
	await context.addCookies([{ name: 'bp-theme', value: 'dark', url: E2E_BASE_URL }]);
	await signOut(page);
	expect(await page.evaluate(() => localStorage.length)).toBe(0);
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	await page.goBack();
	await expect(page).toHaveURL(/\/login/);
});

// Before #1191 the member's transactions were back on screen here, without a request.
test('after sign-out, Back restores no page of the member from the back/forward cache', async () => {
	await withFullBrowser(async (page) => {
		await page.goto('/login', { waitUntil: 'networkidle' });
		await submitSignIn(page);
		// Calibration, on a file the server lets a browser keep: this browser does restore from there.
		await page.goto('/robots.txt');
		await page.evaluate(() => Object.assign(window, { kept: true }));
		await page.goto('/transactions', { waitUntil: 'networkidle' });
		await page.goBack({ waitUntil: 'commit' });
		expect(await page.evaluate(() => 'kept' in window)).toBe(true);
		await page.goto('/transactions', { waitUntil: 'networkidle' });
		await signOut(page);
		await page.goBack({ waitUntil: 'commit' });
		await expect(page).toHaveURL(/\/login/);
	});
});

test('the status bar takes the colour of the page, whatever the phone and the member chose', async ({
	page,
	context
}) => {
	const seen = new Set<string>();
	for (const theme of ['system', 'light', 'dark']) {
		await context.addCookies([{ name: 'bp-theme', value: theme, url: E2E_BASE_URL }]);
		for (const colorScheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme });
			await page.goto('/login');
			const { bar, ground } = await barAndGround(page);
			expect(bar, `${theme} on a ${colorScheme} phone`).toEqual(ground);
			seen.add(ground[0]);
		}
	}
	expect(seen.size).toBe(2);

	// Changed in Settings, with no page load in between.
	await context.addCookies([{ name: 'bp-theme', value: 'light', url: E2E_BASE_URL }]);
	await submitSignIn(page);
	await page.goto('/settings');
	const theme = page.getByRole('group', { name: m.settings_theme_label() });
	await theme.locator('label').filter({ hasText: m.settings_theme_dark() }).click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	const { bar, ground } = await barAndGround(page);
	expect(bar).toEqual(ground);
});
