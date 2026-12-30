import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import type { ActionData, PageData } from './$types';
import RegisterPage from './+page.svelte';

const register = (form: object | null = null) =>
	render(RegisterPage, {
		data: {
			canRegister: true,
			passwordMinLength: 12,
			inviteEmail: null,
			requiresBootstrapToken: false
		} as unknown as PageData,
		form: form as ActionData
	});
const more = () => page.getByRole('button', { name: m.register_profile_add() });
const field = (name: string) => page.getByRole('textbox', { name, exact: true });

/** #1905 */
describe('the name and the date of birth at sign-up', () => {
	it('wait behind one line, and open on the first of them', async () => {
		await register();
		expect(document.querySelector('[name=firstName]')).toBeNull();

		await userEvent.click(more());
		await expect.element(field(m.profile_first_name())).toHaveFocus();
		await expect.element(field(m.profile_last_name())).not.toBeRequired();
		await expect.element(field(m.profile_birth_date())).not.toBeRequired();
		await expect.element(more()).not.toBeInTheDocument();
	});

	it('come back filled in after a refusal, on the field to correct', async () => {
		await register({
			email: 'paul@example.com',
			profile: { firstName: '--', lastName: 'Mercier', birthDate: '' },
			profileField: 'firstName',
			profileError: 'why'
		});
		await expect.element(field(m.profile_first_name())).toHaveFocus();
		await expect.element(field(m.profile_first_name())).toHaveAccessibleDescription('why');
		await expect.element(field(m.profile_last_name())).toHaveValue('Mercier');
	});

	it.each([320, 390, 1280])('fit the page at %i', async (width) => {
		await page.viewport(width, 844);
		await register();
		const label = document.createRange();
		const words = [...(await more().element()).childNodes].find((node) =>
			node.textContent?.includes(m.register_profile_add())
		);
		label.selectNodeContents(words!);
		expect(label.getClientRects()).toHaveLength(1);
		await userEvent.click(more());
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		const form = document.querySelector('form')!.getBoundingClientRect();
		for (const input of document.querySelectorAll('input'))
			expect(input.getBoundingClientRect().right).toBeLessThanOrEqual(form.right + 0.5);
	});
});
