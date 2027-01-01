import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import type { ActionData } from './$types';
import Page from './+page.svelte';

const ADDRESS = 'ada@example.test';
const open = (address: string | null, form: object | null = null) =>
	render(Page, { data: { address } as never, form: form as ActionData, params: {} });
const field = () => page.getByRole('textbox', { name: m.alert_mail_code() });

describe('/register/confirm', () => {
	it('asks for the code, and says where it went', async () => {
		await open(ADDRESS);
		await expect.element(page.getByText(m.alert_mail_sent({ address: ADDRESS }))).toBeVisible();
		await expect.element(field()).toHaveAttribute('autocomplete', 'one-time-code');
		await expect.element(page.getByRole('button', { name: m.register_submit() })).toBeVisible();
	});

	it('keeps the field under a refusal', async () => {
		await open(ADDRESS, { error: m.alert_mail_error_code() });
		await expect.element(page.getByRole('alert')).toMatchTextContent(m.alert_mail_error_code());
		await expect.element(field()).toBeVisible();
	});

	it('sends back to the form where nothing waits', async () => {
		await open(null);
		await expect.element(page.getByText(m.sign_up_confirm_none())).toBeVisible();
		await expect.element(field()).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: m.sign_up_confirm_back() }))
			.toHaveAttribute('href', '/register');
	});

	it('says why when the code ended meanwhile', async () => {
		await open(null, { error: m.alert_mail_error_expired() });
		await expect.element(page.getByRole('alert')).toMatchTextContent(m.alert_mail_error_expired());
	});

	it('tells a signed-in member that the account is made', async () => {
		await open(null, { success: m.register_success_user_created() });
		await expect.element(page.getByText(m.register_success_user_created())).toBeVisible();
		await expect.element(page.getByText(m.sign_up_confirm_none())).not.toBeInTheDocument();
	});
});
