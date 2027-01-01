import {
	chromium,
	expect,
	firefox,
	request,
	test,
	webkit,
	type Browser,
	type Page
} from '@playwright/test';
import { readdirSync } from 'node:fs';
import { SEEDED_BUDGET_CATEGORY, seedMemberData } from '../e2e/seed';
import * as m from '../src/lib/paraglide/messages';
import { ACCESSES, DATABASES, Install, nameImage, type Access, type Database } from './install';

const BROWSERS = { chromium, firefox, webkit };
type BrowserName = keyof typeof BROWSERS;

const EMAIL = 'install@example.test';
const PASSWORD = 'InstallTest-2027!';

/** Every page with no id in its address, read from the routes so that a new one is opened too. */
const PAGES = readdirSync('src/routes', { recursive: true, encoding: 'utf8' })
	.map((file) => file.replaceAll('\\', '/'))
	.filter((file) => /(^|\/)\+page\.svelte$/.test(file) && !file.includes('['))
	.map((file) => `/${file.replace(/\/?\+page\.svelte$/, '')}`)
	// They send a signed-in member away; the journey goes through them.
	.filter((path) => !['/login', '/register'].includes(path))
	.sort();

/** What a browser says on a working install. Anything else in its console fails the test. */
const KNOWN_MESSAGES = [
	// Browsers clear a site's data over HTTPS only. « no-store » on every page is what covers sign-out.
	/Clear-Site-Data header .* Not supported for insecure origins/,
	// Signing out leaves the ended session's cookie behind over plain HTTP (#2020).
	/budgetpilot_session.* has been rejected because a non-HTTPS cookie/
];

test.beforeAll(nameImage);

// Every pair of address and database, each in every browser. The first bug of this kind, #2014, was
// one address nobody had opened.
const installs = Object.keys(ACCESSES).flatMap((access) =>
	(Object.keys(DATABASES) as Database[]).map((database) => ({ access, database }))
);

for (const [index, { access, database }] of installs.entries()) {
	test(`${access}, ${database}`, async () => {
		const { guide, url, signInRefusedBy } = ACCESSES[access];
		test.info().annotations.push({ type: 'guide', description: guide });
		const install = new Install(access, database);
		const browsers: Browser[] = [];
		try {
			install.start();
			await waitUntilServed(url, install);

			const names = Object.keys(BROWSERS) as BrowserName[];
			for (const name of names) browsers.push(await BROWSERS[name].launch());

			// Another browser creates the first account from one install to the next.
			const able = browsers.filter((_, i) => names[i] !== signInRefusedBy);
			const turn = index + Math.floor(index / Object.keys(DATABASES).length);
			await createFirstAccount(able[turn % able.length], url, install.bootstrapToken);

			const results = await Promise.all(
				browsers.map((browser, i) => journey(browser, names[i], ACCESSES[access]))
			);
			expect(results.flat(), `${url}, see ${guide}`).toEqual([]);

			const startup = install
				.appLogs()
				.split('\n')
				.find((line) => line.includes('"event_name":"sys_startup"'));
			expect(startup).toContain(
				`"budgetpilot.config.database_provider":"${DATABASES[database].provider}"`
			);
			expect(startup).toContain(
				`"budgetpilot.config.cookies_secure":${ACCESSES[access].publicInstance !== false}`
			);
		} finally {
			await Promise.all(browsers.map((browser) => browser.close()));
			install.stop();
		}
	});
}

async function waitUntilServed(url: string, install: Install): Promise<void> {
	const context = await request.newContext({ ignoreHTTPSErrors: true });
	let last: unknown;
	try {
		for (const end = Date.now() + 90_000; Date.now() < end;) {
			try {
				const response = await context.get(`${url}/login`, { timeout: 5_000 });
				if (response.ok()) return;
				last = response.status();
			} catch (error) {
				last = error;
			}
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
	} finally {
		await context.dispose();
	}
	throw new Error(`${url} never answered: ${last}\n${install.logs().slice(-4000)}`);
}

async function newPage(browser: Browser, url: string): Promise<Page> {
	const context = await browser.newContext({
		baseURL: url,
		locale: 'en-US',
		ignoreHTTPSErrors: true
	});
	// A click on a page that stopped would otherwise wait for as long as the whole test.
	context.setDefaultTimeout(15_000);
	return context.newPage();
}

async function createFirstAccount(browser: Browser, url: string, token: string): Promise<void> {
	const page = await newPage(browser, url);
	await page.goto('/register', { waitUntil: 'networkidle' });
	await page.locator('[name=email]').fill(EMAIL);
	await page.locator('[name=password]').fill(PASSWORD);
	await page.locator('[name=bootstrapToken]').fill(token);
	await page.getByRole('button', { name: m.register_submit() }).click();
	await expect(page).toHaveURL(`${url}/`);

	const api = await request.newContext({
		baseURL: url,
		ignoreHTTPSErrors: true,
		storageState: await page.context().storageState(),
		extraHTTPHeaders: { Origin: url }
	});
	await seedMemberData(api);
	await api.dispose();
	await page.context().close();
}

/** What one browser went through on one install: everything that went wrong, not only the last thing. */
async function journey(browser: Browser, name: BrowserName, access: Access): Promise<string[]> {
	const failures: string[] = [];
	const page = await newPage(browser, access.url);
	const note = (text: string) => failures.push(`${name} ${new URL(page.url()).pathname}: ${text}`);
	page.on('pageerror', (error) => note(error.stack ?? error.message));
	page.on('console', (message) => {
		const [text] = message.text().split('\n');
		if (message.type() === 'error' && !KNOWN_MESSAGES.some((known) => known.test(text))) note(text);
	});
	try {
		await signInReadWriteSignOut(page, name, access, note);
	} catch (error) {
		note(String(error));
	}
	await page.context().close();
	return failures;
}

async function signInReadWriteSignOut(
	page: Page,
	name: BrowserName,
	{ url, secureContext, signInRefusedBy }: Access,
	note: (text: string) => void
): Promise<void> {
	await page.goto('/login', { waitUntil: 'networkidle' });
	// The calibration: without it a LAN install that the browser trusts would pass for nothing.
	expect(await page.evaluate(() => isSecureContext)).toBe(secureContext);
	await page.locator('[name=email]').fill(EMAIL);
	await page.locator('[name=password]').fill(PASSWORD);
	await page.getByRole('button', { name: m.login_submit() }).click();
	if (name === signInRefusedBy) {
		// The password was right, and the page asks for it again.
		await expect(page).toHaveURL(`${url}/login?redirectTo=%2F`);
		return;
	}
	await expect(page).toHaveURL(`${url}/`);
	// Leaving a page that is still loading its scripts makes Firefox report them as errors.
	await page.waitForLoadState('networkidle');

	for (const path of PAGES) {
		const response = await page.goto(path, { waitUntil: 'networkidle' });
		// The session cookie that a browser refuses to keep shows here and nowhere earlier.
		if (new URL(page.url()).pathname === '/login')
			throw new Error(`${path} asked to sign in again`);
		if (!response?.ok()) note(`answered ${response?.status()}`);
		if (await page.getByRole('heading', { name: m.error_generic_title() }).count())
			note('shows the error page');
	}

	const label = `Written in ${name}`;
	await page.goto('/transactions/new', { waitUntil: 'networkidle' });
	const dialog = page.getByRole('dialog', { name: m.dashboard_manual_modal_title() });
	await dialog.locator('[name=amount]').fill('12.34');
	await dialog.locator('[name=label]').fill(label);
	// Its list opens on real keys only.
	const category = dialog.getByLabel(m.budgets_field_category());
	await category.click();
	await category.pressSequentially(SEEDED_BUDGET_CATEGORY, { delay: 20 });
	await page.getByRole('option', { name: SEEDED_BUDGET_CATEGORY, exact: true }).click();
	await dialog.getByRole('button', { name: m.dashboard_submit_add(), exact: true }).click();
	await expect(dialog).toBeHidden();
	await page.goto('/transactions', { waitUntil: 'networkidle' });
	await expect(page.getByText(label).first()).toBeVisible();

	await page.evaluate(() => fetch('/logout', { method: 'POST', body: new URLSearchParams() }));
	await page.goto('/transactions', { waitUntil: 'networkidle' });
	await expect(page).toHaveURL(/\/login/);
}
