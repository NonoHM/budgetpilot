import {
	readMail,
	startSmtpServer,
	type SmtpServer
} from '../src/lib/server/mail/smtpServer.testing';
import { expect, test } from './fixtures';
import {
	bootOwnInstance,
	OWNER_PASSWORD,
	registerOwner,
	type OwnInstance
} from './support/ownInstance';

/** A member's own address (#2030) as a journey: the two mails, and the sign-in that follows. */
test.describe.configure({ retries: 0 });

const OLD = 'change-email-owner@budgetpilot.test';
const NEW = 'change-email-new@budgetpilot.test';

let smtp: SmtpServer;
let instance: OwnInstance | undefined;

test.beforeAll(async () => {
	smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
	instance = await bootOwnInstance({
		name: 'change-email',
		port: 4198,
		env: {
			BP_SMTP_HOST: '127.0.0.1',
			BP_SMTP_PORT: String(smtp.port),
			BP_SMTP_SECURITY: 'off',
			BP_SMTP_FROM: 'budget@budgetpilot.test'
		}
	});
	await (await registerOwner(instance, OLD)).dispose();
});

test.afterAll(async () => {
	await instance?.stop();
	await smtp?.close();
});

const sentTo = (address: string) => smtp.messages.map(readMail).filter(({ to }) => to === address);

test('a new address is used once its code came back', async ({ browser }) => {
	const context = await browser.newContext({ baseURL: instance!.baseUrl, locale: 'en-US' });
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: instance!.baseUrl }]);
	const page = await context.newPage();
	const signIn = async (email: string) => {
		await page.goto('/login');
		await page.locator('input[name="email"]').fill(email);
		await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
		await page.locator('form button[type="submit"]').first().click();
	};
	const openDialog = async () => {
		await page.goto('/settings?view=account');
		await page.waitForLoadState('networkidle');
		await page.getByRole('button', { name: 'Change email address' }).click();
	};

	await signIn(OLD);
	await page.waitForURL((url) => !url.pathname.startsWith('/login'));
	await openDialog();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'New email address' }).fill(NEW);
	await dialog.locator('input[name="currentPassword"]').fill(OWNER_PASSWORD);
	await dialog.getByRole('button', { name: 'Get a code' }).click();
	const code = dialog.getByRole('textbox', { name: 'Code received' });
	await expect(code).toBeFocused();
	expect(sentTo(NEW)).toHaveLength(1);
	const sent = /^\d{6}$/m.exec(sentTo(NEW)[0].text)![0];

	// The phone that reloads the page while the mail is read.
	await openDialog();
	await expect(code).toBeFocused();

	// The link of the mail: nothing in a browser that did not ask, the change in this one.
	const link = `/settings?view=account#email-code-${sent}`;
	expect(sentTo(NEW)[0].text).toContain(instance!.baseUrl + link);
	expect(sentTo(NEW)[0].html).toContain(`href="${instance!.baseUrl}${link}"`);
	const other = await browser.newContext({
		baseURL: instance!.baseUrl,
		storageState: {
			cookies: (await context.cookies()).filter(({ name }) => !name.includes('email_change')),
			origins: []
		}
	});
	const elsewhere = await other.newPage();
	await elsewhere.goto(link);
	await expect(elsewhere.getByText('Nothing to confirm here')).toBeVisible();
	await expect(elsewhere.getByRole('dialog')).toBeHidden();
	await other.close();
	// In the tab already on that page, where only the hash changes.
	await page.goto('/settings?view=account');
	await page.waitForLoadState('networkidle');
	await page.evaluate((hash) => (location.hash = hash), `#email-code-${sent}`);
	await expect(code).toHaveValue(sent);
	expect(page.url()).not.toContain(sent);
	await page.goto('/');
	await page.goto(link);
	await expect(code).toHaveValue(sent);
	expect(page.url()).not.toContain(sent);
	await dialog.getByRole('button', { name: 'Confirm' }).click();
	await expect(page.getByText('Email address changed.', { exact: true })).toBeVisible();
	await expect(dialog).toBeHidden();
	await expect(page.locator('main').getByText(NEW, { exact: true })).toBeVisible();
	await expect.poll(() => sentTo(OLD).length).toBe(1);
	expect(sentTo(OLD)[0].text + sentTo(OLD)[0].html).not.toContain('http');

	await context.clearCookies({ name: /session/ });
	await signIn(OLD);
	await expect(page.getByRole('alert')).toBeVisible();
	await signIn(NEW);
	await page.waitForURL((url) => !url.pathname.startsWith('/login'));
	expect(instance!.log()).not.toContain(sent);
	expect(instance!.log()).not.toContain(NEW);
	await context.close();
});
