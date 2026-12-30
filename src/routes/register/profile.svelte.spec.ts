import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import type { ActionData, PageData } from './$types';
import RegisterPage from './+page.svelte';

const register = (form: object | null = null, data: object = {}) =>
	render(RegisterPage, {
		data: {
			canRegister: true,
			passwordMinLength: 12,
			inviteEmail: null,
			requiresBootstrapToken: false,
			...data
		} as unknown as PageData,
		form: form as ActionData
	});
const more = () => page.getByRole('button', { name: m.profile_birth_date() });
const field = (name: string) => page.getByRole('textbox', { name, exact: true });

/** #1905 */
describe('the name and the date of birth at sign-up', () => {
	it('start with the name, and keep the date behind one line', async () => {
		await register();
		const names = [...document.querySelectorAll<HTMLInputElement>('form input')].map(
			({ name }) => name
		);
		expect(names).toEqual(['firstName', 'lastName', 'email', 'password']);

		await userEvent.click(more());
		await expect.element(field(m.profile_birth_date())).toHaveFocus();
		await expect.element(more()).not.toBeInTheDocument();
	});

	// The star and the field's own `required` say the same: one without the other misleads someone.
	it('are the only fields without the star of a required one', async () => {
		await register(null, { requiresBootstrapToken: true });
		await userEvent.click(more());
		const starred = [
			...document.querySelectorAll<HTMLInputElement>('form input:not([type=hidden])')
		].map((input) => ({
			required: input.required,
			star: [...(input.labels ?? [])].some((label) => label.textContent?.includes('*'))
		}));
		expect(starred.map(({ star }) => star)).toEqual([false, false, true, true, true, false]);
		expect(starred.map(({ required }) => required)).toEqual(starred.map(({ star }) => star));
		// Drawn for the eye: a screen reader hears « required » from the field.
		await expect.element(field(m.register_email_label())).toBeRequired();
		await expect.element(page.getByText(m.register_form_note())).toBeVisible();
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

	const refusal = {
		email: 'paul@example.com',
		profile: { firstName: 'Paul', lastName: 'Mercier', birthDate: '2990-01-02' },
		profileField: 'birthDate',
		profileError: 'why'
	};

	it('drop the refusal once the field is corrected', async () => {
		await register(refusal);
		await expect.element(page.getByText('why')).toBeVisible();
		await userEvent.fill(field(m.profile_birth_date()), '02/01/1990');
		await expect.element(page.getByText('why')).not.toBeInTheDocument();
	});

	// The tab bar of a phone covers the foot of the screen, and with it a reason said just above it.
	it('bring the refused field to the middle of the screen', async () => {
		await page.viewport(390, 400);
		const first = await register();
		await userEvent.click(more());
		const box = (await field(m.profile_birth_date()).element()).getBoundingClientRect();
		const scrolled = scrollY;
		await first.unmount();
		scrollTo(0, 0);

		// Whole on the screen, at its very foot: taking the focus scrolls nothing.
		const height = Math.ceil(box.bottom + scrolled) + 4;
		await page.viewport(390, height);
		await register(refusal);
		await expect.element(field(m.profile_birth_date())).toHaveFocus();
		const why = (await page.getByText('why').element()).getBoundingClientRect();
		expect(why.bottom).toBeLessThan(height - 80);
	});

	// A round trip would empty the password, for a field nobody had to fill in.
	it.each([
		[m.profile_first_name(), '--', () => m.profile_error_name({ max: 100 })],
		[m.profile_birth_date(), '02/01/2990', () => m.profile_error_birth_date()]
	])('refuse a wrong %s before anything is sent', async (label, typed, why) => {
		await register();
		const sent = vi.fn((event: Event) => event.preventDefault());
		document.querySelector('form')!.addEventListener('submit', sent);
		await userEvent.fill(page.getByRole('textbox', { name: 'Email' }), 'paul@example.com');
		await userEvent.fill(
			document.querySelector<HTMLInputElement>('[name=password]')!,
			'velours-cactus-ardoise'
		);
		if (label === m.profile_birth_date()) await userEvent.click(more());
		await userEvent.fill(field(label), typed);
		const submit = page.getByRole('button', { name: m.register_submit() });
		// Leaves the field first: its reason, said on leaving, moves the button from under the press.
		await userEvent.click(page.getByRole('textbox', { name: 'Email' }));
		const bubble = vi.fn((event: Event) => event.defaultPrevented);
		(await field(label).element()).addEventListener('invalid', bubble);
		await userEvent.click(submit);
		await expect.element(field(label)).toHaveAccessibleDescription(why());
		await expect.element(field(label)).toHaveFocus();
		// The browser's bubble would say the same, over the field below.
		expect(bubble).toHaveReturnedWith(true);
		expect(sent).not.toHaveBeenCalled();

		await userEvent.clear(field(label));
		await userEvent.click(submit);
		expect(sent).toHaveBeenCalledOnce();
	});

	it.each([320, 390, 1280])('fit the page at %i', async (width) => {
		await page.viewport(width, 844);
		await register();
		const label = document.createRange();
		const words = [...(await more().element()).childNodes].find((node) =>
			node.textContent?.includes(m.profile_birth_date())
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
