import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';
import LoginPage from './+page.svelte';

const open = (notice: string | null = null) =>
	render(LoginPage, {
		data: { canRegister: false, notice, signedOutIdle: false } as unknown as PageData,
		form: null
	});

describe('/login, a forgotten password (#2029)', () => {
	it('has a link to choose another one', async () => {
		await open();
		await expect
			.element(page.getByRole('link', { name: m.login_forgot() }))
			.toHaveAttribute('href', '/forgot-password');
	});

	it('says it was changed', async () => {
		await open('password_reset');
		await expect.element(page.getByText(m.login_notice_password_reset())).toBeVisible();
	});
});
