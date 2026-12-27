import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import type { ActionData, PageData } from './$types';
import LoginPage from './+page.svelte';

const data = { canRegister: true, notice: null, signedOutIdle: false } as unknown as PageData;
const drawing = () => document.getAnimations().filter((a) => a instanceof CSSAnimation);

afterEach(() => page.viewport(414, 896));

// A refused sign-in is a full page load, so the server renders the page again: without the
// condition the ribbon would draw itself after every typo.
describe('the sign-in page', () => {
	it('draws the ribbon on arrival', async () => {
		await page.viewport(1280, 800);
		await render(LoginPage, { data, form: null, params: {} });
		expect(drawing()).toHaveLength(1);
	});

	it('does not draw it again after a refused sign-in', async () => {
		await page.viewport(1280, 800);
		const form = { error: 'Identifiants invalides' } as ActionData;
		await render(LoginPage, { data, form, params: {} });
		await expect.element(page.getByText('Identifiants invalides')).toBeInTheDocument();
		expect(drawing()).toHaveLength(0);
	});

	it('leaves the fields to a password manager', async () => {
		const { container } = await render(LoginPage, { data, form: null, params: {} });
		const fields = [...container.querySelectorAll('input')];
		expect(fields.map((f) => [f.name, f.type, f.autocomplete])).toEqual([
			['email', 'email', 'email'],
			['password', 'password', 'current-password']
		]);
	});
});
