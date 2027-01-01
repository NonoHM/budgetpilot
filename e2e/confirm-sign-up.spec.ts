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

/** An open sign-up with a mail server (#2030) as a journey: the form, the mail, the account. */
test.describe.configure({ retries: 0 });

const OWNER = 'sign-up-owner@budgetpilot.test';
const MISTYPED = 'sign-up-mistyped@budgetpilot.test';
const NEW = 'sign-up-new@budgetpilot.test';

let smtp: SmtpServer;
let instance: OwnInstance | undefined;

test.beforeAll(async () => {
	smtp = await startSmtpServer({ key: '', cert: '' }, { offersStartTls: false });
	instance = await bootOwnInstance({
		name: 'confirm-sign-up',
		port: 4199,
		env: {
			REGISTRATION_MODE: 'open',
			BP_SMTP_HOST: '127.0.0.1',
			BP_SMTP_PORT: String(smtp.port),
			BP_SMTP_SECURITY: 'off',
			BP_SMTP_FROM: 'budget@budgetpilot.test'
		}
	});
	// The first account gets no code: nobody could repair a wrong mail server without it.
	await (await registerOwner(instance, OWNER)).dispose();
});

test.afterAll(async () => {
	await instance?.stop();
	await smtp?.close();
});

const sentTo = (address: string) => smtp.messages.map(readMail).filter(({ to }) => to === address);

test('an account is made once the code came back', async ({ browser }) => {
	expect(sentTo(OWNER)).toHaveLength(0);
	const context = await browser.newContext({ baseURL: instance!.baseUrl, locale: 'en-US' });
	await context.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'en', url: instance!.baseUrl }]);
	const page = await context.newPage();
	const submit = page.getByRole('button', { name: 'Create account' });
	const code = page.getByRole('textbox', { name: 'Code received' });

	await page.goto('/register');
	await page.locator('input[name="firstName"]').fill('Ada');
	await page.locator('input[name="email"]').fill(MISTYPED);
	await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
	await submit.click();
	await page.waitForURL('**/register/confirm');
	await expect(page.getByText(MISTYPED)).toBeVisible();

	// The pencil: the form again, with what was typed but the password.
	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: 'Another address' }).click();
	await page.waitForURL('**/register');
	await expect(page.locator('input[name="firstName"]')).toHaveValue('Ada');
	await expect(page.locator('input[name="email"]')).toHaveValue(MISTYPED);
	await expect(page.locator('input[name="password"]')).toHaveValue('');
	await page.locator('input[name="email"]').fill(NEW);
	await page.locator('input[name="password"]').fill(OWNER_PASSWORD);
	await submit.click();
	await page.waitForURL('**/register/confirm');

	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: 'Resend' }).click();
	await expect.poll(() => sentTo(NEW).length).toBe(2);
	const { text, html } = sentTo(NEW).at(-1)!;
	const sent = /^\d{6}$/m.exec(text)![0];

	// The link of the mail: nothing in a browser that did not ask, the code filled in here.
	const link = `/register/confirm#email-code-${sent}`;
	expect(html).toContain(`href="${instance!.baseUrl}${link}"`);
	const other = await browser.newContext({ baseURL: instance!.baseUrl, locale: 'en-US' });
	const elsewhere = await other.newPage();
	await elsewhere.goto(link);
	await expect(elsewhere.getByText('Nothing to confirm here')).toBeVisible();
	await other.close();
	await page.goto('/login');
	await page.goto(link);
	await expect(code).toHaveValue(sent);
	expect(page.url()).not.toContain(sent);

	await submit.click();
	await page.waitForURL((url) => url.pathname === '/');
	expect(instance!.log()).not.toContain(sent);
	expect(instance!.log()).not.toContain(NEW);
	await context.close();
});
