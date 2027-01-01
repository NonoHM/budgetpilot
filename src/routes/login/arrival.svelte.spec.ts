import * as m from '$lib/paraglide/messages';
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import type { ActionData, PageData } from './$types';
import type { ActionData as RegisterForm, PageData as RegisterData } from '../register/$types';
import RegisterPage from '../register/+page.svelte';
import LoginPage from './+page.svelte';

const login = (error?: string) =>
	render(LoginPage, {
		data: { canRegister: true, notice: null, signedOutIdle: false } as unknown as PageData,
		form: (error ? { error } : null) as ActionData
	});
const register = (error?: string) =>
	render(RegisterPage, {
		data: {
			canRegister: true,
			inviteEmail: null,
			requiresBootstrapToken: false
		} as unknown as RegisterData,
		form: (error ? { error } : null) as RegisterForm
	});
const drawing = () => document.getAnimations().filter((a) => a instanceof CSSAnimation);

afterEach(() => page.viewport(414, 896));

// A refused form is a full page load, so the server renders the page again: without the condition
// the ribbon would draw itself after every typo.
describe.each([
	{ name: 'sign-in', open: login, names: [], password: 'current-password' },
	{
		name: 'sign-up',
		open: register,
		names: [
			['firstName', 'text', 'given-name'],
			['lastName', 'text', 'family-name']
		],
		password: 'new-password'
	}
])('the $name page', ({ open, names, password }) => {
	it('draws the ribbon on arrival', async () => {
		await page.viewport(1280, 800);
		await open();
		expect(drawing()).toHaveLength(1);
	});

	it('does not draw it again after a refusal', async () => {
		await page.viewport(1280, 800);
		await open('Refus');
		await expect.element(page.getByText('Refus')).toBeInTheDocument();
		expect(drawing()).toHaveLength(0);
	});

	it('leaves the fields to a password manager', async () => {
		const { container } = await open();
		const fields = [...container.querySelectorAll('input')];
		expect(fields.map((f) => [f.name, f.type, f.autocomplete])).toEqual([
			...names,
			['email', 'email', 'email'],
			['password', 'password', password]
		]);
	});
});

it('says that the bank consent of a deleted account was not withdrawn (#832)', async () => {
	render(LoginPage, {
		data: {
			canRegister: true,
			notice: 'bank_consent_kept',
			signedOutIdle: false
		} as unknown as PageData,
		form: null
	});
	const warning = page.getByRole('alert');
	await expect
		.element(warning.getByText(m.login_notice_bank_consent_kept(), { exact: true }))
		.toBeVisible();
	await warning.getByRole('button', { name: m.bank_consent_kept_help() }).click();
	await expect.element(page.getByRole('tooltip')).toHaveTextContent(m.bank_consent_kept_help());
});
