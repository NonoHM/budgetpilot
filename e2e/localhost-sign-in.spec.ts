import type { BrowserContext } from '@playwright/test';
import { expect, test } from './fixtures';
import {
	bootOwnInstance,
	OWNER_PASSWORD,
	registerOwner,
	type OwnInstance
} from './support/ownInstance';

/**
 * #2020: signing in on a default install, `http://localhost`, with `PUBLIC_INSTANCE` left at the
 * value `.env.example` gives it. Safari before version 27 drops a cookie marked `Secure` there, and
 * the sign-in went back to its own page. This suite has Chromium alone, which keeps such a cookie,
 * so the DETECTOR is the flag as the browser stored it, not the fact of being signed in. The suite's
 * shared server cannot show it: `.env.test` sets `PUBLIC_INSTANCE=false`.
 *
 * The second test is the update from 1.7: that version's cookie is `Secure`, and a browser may
 * refuse to let a plain cookie replace one. The session must go on, and sign-out and sign-in work.
 */

test.describe.configure({ mode: 'serial', retries: 0 });

const EMAIL = 'localhost-owner@budgetpilot.test';
const SESSION_COOKIE = 'budgetpilot_session';
let instance: OwnInstance;

test.beforeAll(async () => {
	test.setTimeout(90_000);
	instance = await bootOwnInstance({
		name: 'localhost-sign-in',
		port: 4197,
		env: { PUBLIC_INSTANCE: 'true' }
	});
	await (await registerOwner(instance, EMAIL)).dispose();
});

test.afterAll(async () => {
	await instance?.stop();
});

async function sessionCookie(context: BrowserContext) {
	return (await context.cookies(instance.baseUrl)).find(({ name }) => name === SESSION_COOKIE);
}

async function signIn(context: BrowserContext): Promise<void> {
	const page = await context.newPage();
	await page.goto(`${instance.baseUrl}/login`);
	await page.locator('input[name="email"]').fill(EMAIL);
	await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
	await page.locator('form button[type="submit"]').first().click();
	await page.waitForURL((url) => !url.pathname.startsWith('/login'));
	await page.close();
}

/** Where the instance sends this browser when it asks for a page of a signed-in member. */
async function arrivesAt(context: BrowserContext): Promise<string> {
	const page = await context.newPage();
	await page.goto(`${instance.baseUrl}/transactions`);
	const { pathname } = new URL(page.url());
	await page.close();
	return pathname;
}

/** Posts a form from a page of the app, as the browser itself would. */
async function postForm(
	context: BrowserContext,
	action: string,
	fields: Record<string, string>
): Promise<void> {
	const page = await context.newPage();
	await page.goto(`${instance.baseUrl}/transactions`);
	const answered = page.waitForResponse(
		(response) =>
			response.request().method() === 'POST' && new URL(response.url()).pathname === action
	);
	await page.evaluate(
		([target, values]) => {
			const form = document.createElement('form');
			Object.assign(form, { method: 'post', action: target });
			for (const [name, value] of Object.entries(values)) {
				form.append(Object.assign(document.createElement('input'), { name, value }));
			}
			document.body.append(form);
			form.submit();
		},
		[action, fields] as const
	);
	await answered;
	await page.waitForLoadState();
	await page.close();
}

test('the session cookie on http://localhost is one every browser keeps', async ({ browser }) => {
	const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	expect(await arrivesAt(context)).toBe('/login');

	await signIn(context);

	expect(await sessionCookie(context)).toMatchObject({
		domain: 'localhost',
		path: '/',
		secure: false,
		httpOnly: true,
		sameSite: 'Lax'
	});
	expect(await arrivesAt(context)).toBe('/transactions');
	await context.close();
});

test('a session opened before the update goes on, and can be ended and replaced', async ({
	browser
}) => {
	const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	await signIn(context);
	const signedIn = await sessionCookie(context);
	// The same session, in the cookie 1.7 would have written.
	await context.clearCookies({ name: SESSION_COOKIE });
	await context.addCookies([{ ...signedIn!, secure: true }]);
	expect((await sessionCookie(context))?.secure).toBe(true);
	expect(await arrivesAt(context)).toBe('/transactions');

	// A sign-in over the live Secure cookie replaces it: one session cookie, the new one. Sent as a
	// form by the page, so the browser applies its own rule on replacing a Secure cookie.
	await postForm(context, '/login', { email: EMAIL, password: OWNER_PASSWORD });
	const after = (await context.cookies(instance.baseUrl)).filter(
		({ name }) => name === SESSION_COOKIE
	);
	expect(after).toHaveLength(1);
	expect(after[0].secure).toBe(false);
	expect(after[0].value).not.toBe(signedIn!.value);
	expect(await arrivesAt(context)).toBe('/transactions');

	// Sign-out removes a Secure one too.
	await context.clearCookies({ name: SESSION_COOKIE });
	await context.addCookies([{ ...after[0], secure: true }]);
	await postForm(context, '/logout', {});
	expect(await sessionCookie(context)).toBeUndefined();
	await context.close();
});
