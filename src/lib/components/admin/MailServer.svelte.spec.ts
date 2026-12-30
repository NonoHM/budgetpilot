import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';

type Result = { type: string; data?: unknown };
type Answer = (given: { result: Result; update: () => Promise<void> }) => Promise<void>;
const kit = vi.hoisted(() => ({
	submit: (): Answer => async () => {},
	posted: [] as string[],
	answer: undefined as undefined | ((result: Result) => Promise<void>)
}));
const update = vi.fn(async () => {});
vi.mock('$lib/forms/enhance', () => ({
	enhance: (form: HTMLFormElement, submit: () => Answer) => {
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			kit.posted.push(form.getAttribute('action')!);
			const answer = submit();
			kit.answer = (result) => answer({ result, update });
		});
	}
}));

import MailServer from './MailServer.svelte';

const mail = {
	server: 'smtp.example.test:587',
	encrypted: true,
	from: 'budget@example.test',
	to: 'paul.mercier@example.test'
};
const button = () => page.getByRole('button', { name: new RegExp(`^${m.alert_push_test()}`) });
const accepted = () => page.getByText(m.admin_mail_sent({ to: mail.to }));

describe('the mail server on /admin (#1735)', () => {
	beforeEach(() => {
		kit.posted = [];
		update.mockClear();
	});

	it('says there is none, and offers no test', async () => {
		await render(MailServer, { mail: null });
		await expect.element(page.getByText(m.admin_mail_off(), { exact: true })).toBeVisible();
		expect(button().query()).toBeNull();
	});

	it('names the server and the sender, and says when nothing is encrypted', async () => {
		const view = await render(MailServer, { mail });
		await expect.element(page.getByText(mail.server, { exact: true })).toBeVisible();
		await expect.element(page.getByText(mail.from, { exact: true })).toBeVisible();
		expect(view.container.textContent).not.toContain(m.admin_mail_clear());
		await view.rerender({ mail: { ...mail, encrypted: false } });
		await expect
			.element(page.getByText(`${mail.server}, ${m.admin_mail_clear()}`, { exact: true }))
			.toBeVisible();
	});

	it('sends one test at a time, then says where to look for it', async () => {
		await render(MailServer, { mail });
		await button().click();
		const busy = page.getByRole('button', { name: m.alert_push_testing() });
		await expect.element(busy).toHaveAttribute('aria-busy', 'true');
		await busy.click();
		expect(kit.posted).toEqual(['?/sendTestMail']);
		await kit.answer!({ type: 'success' });
		await expect.element(accepted()).toBeVisible();
	});

	it('gives the reason of a failure, and drops it on the next try', async () => {
		await render(MailServer, { mail });
		await button().click();
		await kit.answer!({ type: 'success' });
		await expect.element(accepted()).toBeVisible();
		await button().click();
		await kit.answer!({ type: 'failure', data: { mailError: 'Nobody there.' } });
		await expect.element(page.getByRole('alert')).toHaveTextContent('Nobody there.');
		expect(accepted().query()).toBeNull();
		await button().click();
		await vi.waitFor(() => expect(page.getByRole('alert').query()).toBeNull());
	});

	it('does not call a cut connection a refusal: the message may have left', async () => {
		await render(MailServer, { mail });
		await button().click();
		await kit.answer!({ type: 'error' });
		await expect.element(page.getByRole('alert')).toHaveTextContent(m.admin_mail_error_no_answer());
	});

	it('follows a session that ended to the sign-in page', async () => {
		await render(MailServer, { mail });
		await button().click();
		await kit.answer!({ type: 'redirect' });
		expect(update).toHaveBeenCalledOnce();
	});
});
