import * as OTPAuth from 'otpauth';
import * as m from '../src/lib/paraglide/messages';
import { E2E_LOCALE } from './config';
import { expect, test } from './fixtures';
import {
	bootOwnInstance,
	OWNER_PASSWORD,
	registerOwner,
	type OwnInstance
} from './support/ownInstance';

/**
 * #1740 on the built app: a member the instance requires two-factor of reaches nothing but its
 * setup, and is shown the recovery codes on the answer that turns it on. That answer is the one
 * place they are ever shown, and the guard that held the member runs around it: a redirect there
 * would lose them, which no fake sees. Once with JavaScript and once without.
 */
// One test boots a server of its own.
test.describe.configure({ retries: 0, timeout: 60_000 });

const OWNER = 'required-owner@budgetpilot.test';
const code = (secret: string) =>
	new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();

for (const javaScriptEnabled of [true, false]) {
	test(`the setup holds the member, then shows the codes (JavaScript ${javaScriptEnabled ? 'on' : 'off'})`, async ({
		browser
	}) => {
		let instance: OwnInstance | undefined;
		try {
			instance = await bootOwnInstance({
				name: 'two-factor-required',
				port: 4193,
				env: { BP_REQUIRE_TWO_FACTOR: 'everyone' }
			});
			await (await registerOwner(instance, OWNER)).dispose();
			const context = await browser.newContext({
				baseURL: instance.baseUrl,
				storageState: { cookies: [], origins: [] },
				javaScriptEnabled
			});
			await context.addCookies([
				{ name: 'PARAGLIDE_LOCALE', value: E2E_LOCALE, url: instance.baseUrl }
			]);
			const page = await context.newPage();
			await page.goto('/login');
			await page.locator('input[name="email"]').fill(OWNER);
			await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
			await page.locator('form button[type="submit"]').first().click();
			await expect(page).toHaveURL(/\/two-factor-setup$/);

			for (const door of ['/', '/settings', '/settings/export', '/admin', '/admin/settings']) {
				await page.goto(door);
				await expect(page, door).toHaveURL(/\/two-factor-setup$/);
			}
			const written = await context.request.post('/categories?/createCategory', {
				form: { name: 'HeldBack' },
				headers: { Accept: 'application/json', Origin: instance.baseUrl },
				maxRedirects: 0
			});
			expect(((await written.json()) as { type?: string }).type).toBe('redirect');

			const enable = page.getByRole('button', { name: m.settings_mfa_setup_submit() });
			const secret = await page.locator('input[name="secretBase32"]').inputValue();
			await page.locator('input[name="currentPassword"]').fill('wrong');
			await page.locator('input[name="code"]').fill(code(secret));
			await enable.click();
			await expect(page.getByRole('alert')).toBeVisible();
			await expect(page.locator('input[name="secretBase32"]')).toHaveValue(secret);

			await page.locator('input[name="currentPassword"]').fill(OWNER_PASSWORD);
			await page.locator('input[name="code"]').fill(code(secret));
			await enable.click();
			await expect(
				page.getByRole('heading', { name: m.settings_mfa_recovery_codes_title() })
			).toBeVisible();
			const codes = (await page.getByRole('main').innerText()).match(/[0-9A-F]{5}-[0-9A-F]{5}/g)!;
			expect(codes).toHaveLength(10);

			await page.getByRole('link', { name: m.settings_mfa_recovery_codes_confirm() }).click();
			await expect(page).toHaveURL(`${instance.baseUrl}/`);
			await page.goto('/two-factor-setup');
			await expect(page).toHaveURL(`${instance.baseUrl}/`);

			// Another phone, with the old one lost: a recovery code stands for it, in one step.
			if (javaScriptEnabled) {
				await page.goto('/settings?view=account');
				await page.getByRole('button', { name: m.settings_mfa_replace() }).click();
				const dialog = page.getByRole('dialog');
				const next = await dialog.locator('input[name="secretBase32"]').inputValue();
				expect(next).not.toBe(secret);
				await dialog.locator('input[name="newCode"]').fill(code(next));
				await dialog.locator('input[name="currentPassword"]').fill(OWNER_PASSWORD);
				await dialog.locator('input[name="code"]').fill(codes[0]);
				await dialog.getByRole('button', { name: m.settings_mfa_replace_submit() }).click();
				await expect(
					dialog.getByRole('heading', { name: m.settings_mfa_recovery_codes_title() })
				).toBeVisible();
				expect(await dialog.innerText()).not.toContain(codes[1]);
			}
			await context.close();
		} finally {
			await instance?.stop();
		}
	});
}
