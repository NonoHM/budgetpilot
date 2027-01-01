import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import type { ActionData } from './$types';
import Page from './+page.svelte';

const open = (available: boolean, form: object | null = null) =>
	render(Page, {
		data: { available } as never,
		form: form as ActionData,
		params: {}
	});
const field = () => page.getByRole('textbox', { name: m.login_email_label() });
const back = () => page.getByRole('link', { name: m.forgot_password_back() });

describe('/forgot-password', () => {
	it('asks for the address, and lets the browser fill it in', async () => {
		await open(true);
		await expect.element(field()).toHaveAttribute('autocomplete', 'email');
		await expect.element(back()).toHaveAttribute('href', '/login');
	});

	it('then says the same whatever the address, and shows it back', async () => {
		await open(true, { sentTo: 'paul@example.test' });
		await expect
			.element(page.getByRole('status'))
			.toMatchTextContent(m.forgot_password_sent({ email: 'paul@example.test' }));
		await expect.element(field()).not.toBeInTheDocument();
	});

	it('keeps the form under a refusal', async () => {
		await open(true, { error: m.forgot_password_too_many() });
		await expect.element(page.getByRole('alert')).toMatchTextContent(m.forgot_password_too_many());
		await expect.element(field()).toBeVisible();
	});

	it('sends to an administrator where no mail can leave', async () => {
		await open(false);
		await expect.element(page.getByText(m.forgot_password_unavailable())).toBeVisible();
		await expect.element(field()).not.toBeInTheDocument();
		await expect.element(back()).toBeVisible();
	});
});
