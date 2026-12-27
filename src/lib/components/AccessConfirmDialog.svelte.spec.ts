import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import { REAUTH_FIELDS, type AccessMethod } from '$lib/domain/reauthFields';
import AccessConfirmDialog from './AccessConfirmDialog.svelte';

/**
 * The shared dialog for an action one factor allows: the method is the member's choice, one field at
 * a time, and none at all while a recent confirmation holds.
 */
const names = () =>
	[...document.querySelectorAll<HTMLInputElement>('form input')].map((input) => input.name);

function open(access: { confirmed: boolean; methods: AccessMethod[] }) {
	return render(AccessConfirmDialog, {
		open: true,
		action: '?/act',
		errorKey: 'actError',
		title: 'Act?',
		confirmLabel: 'Act',
		access,
		fields: { targetId: 't1' },
		onClose: vi.fn()
	});
}

const useCode = () => page.getByRole('button', { name: m.access_use_code() });
const usePassword = () => page.getByRole('button', { name: m.access_use_password() });

describe('AccessConfirmDialog.svelte', () => {
	it('asks for the password first, and offers no other method when there is none', async () => {
		expect.assertions(3);
		await open({ confirmed: false, methods: ['password'] });

		expect(names()).toEqual(['targetId', REAUTH_FIELDS.password]);
		expect(useCode().elements()).toEqual([]);
		expect(usePassword().elements()).toEqual([]);
	});

	// ONE field at a time: a password the browser filled in, left mounted behind the code, would be
	// posted with it and is the one the server judges.
	it('switches to the code and back, replacing the field and moving the focus into it', async () => {
		expect.assertions(6);
		await open({ confirmed: false, methods: ['password', 'code'] });
		await page.getByLabelText(m.login_password_label(), { exact: true }).fill('typed');

		await useCode().click();
		expect(names()).toEqual(['targetId', REAUTH_FIELDS.code]);
		const code = page.getByLabelText(m.settings_delete_confirm_code_label());
		await expect.element(code).toHaveFocus();
		await expect.element(code).toHaveAttribute('autocomplete', 'one-time-code');

		await usePassword().click();
		expect(names()).toEqual(['targetId', REAUTH_FIELDS.password]);
		const password = page.getByLabelText(m.login_password_label(), { exact: true });
		await expect.element(password).toHaveFocus();
		await expect.element(password).toHaveValue('');
	});

	it('asks for nothing while the access is confirmed, and still asks to confirm the action', async () => {
		expect.assertions(3);
		await open({ confirmed: true, methods: ['password', 'code'] });

		expect(names()).toEqual(['targetId']);
		expect(useCode().elements()).toEqual([]);
		await expect.element(page.getByRole('button', { name: 'Act' })).toBeVisible();
	});

	// The page's knowledge can be older than the window: the server refuses, the page data refreshes,
	// and the person is put in the field that appeared, with the action still one press away.
	it('asks in place when the confirmation turns out to be over', async () => {
		expect.assertions(4);
		const { rerender } = await open({ confirmed: true, methods: ['password'] });
		const fetched = vi.spyOn(window, 'fetch').mockImplementation(async () => {
			await rerender({ access: { confirmed: false, methods: ['password'] } });
			return Response.json({ type: 'failure', status: 400, data: '[{"actError":1},"No."]' });
		});
		try {
			await page.getByRole('button', { name: 'Act' }).click();
			const password = page.getByLabelText(m.login_password_label(), { exact: true });
			await expect.element(password).toHaveFocus();
			await expect.element(page.getByRole('button', { name: 'Act' })).toBeVisible();
			expect(names()).toEqual(['targetId', REAUTH_FIELDS.password]);
			expect(page.getByRole('alert').elements()).toEqual([]);
		} finally {
			fetched.mockRestore();
		}
	});

	it('shows a refusal that no field can answer', async () => {
		expect.assertions(1);
		const fetched = vi
			.spyOn(window, 'fetch')
			.mockImplementation(async () =>
				Response.json({ type: 'failure', status: 404, data: '[{"actError":1},"Gone."]' })
			);
		try {
			await open({ confirmed: true, methods: ['password'] });
			await page.getByRole('button', { name: 'Act' }).click();
			await expect.element(page.getByRole('alert')).toHaveTextContent('Gone.');
		} finally {
			fetched.mockRestore();
		}
	});

	it('opens on the password again after a close on the code', async () => {
		expect.assertions(2);
		await open({ confirmed: false, methods: ['password', 'code'] });
		await useCode().click();
		expect(names()).toEqual(['targetId', REAUTH_FIELDS.code]);

		// The page owns `open`, which stays true here: what is read is the choice the close dropped.
		await page.getByRole('button', { name: m.common_cancel() }).click();
		await expect.poll(names).toEqual(['targetId', REAUTH_FIELDS.password]);
	});

	it('typing after a refusal clears it and brings the action back', async () => {
		expect.assertions(4);
		const fetched = vi.spyOn(window, 'fetch').mockImplementation(async () =>
			Response.json({
				type: 'failure',
				status: 400,
				data: '[{"actError":1},"No."]'
			})
		);
		try {
			await open({ confirmed: false, methods: ['password'] });
			const password = page.getByLabelText(m.login_password_label(), { exact: true });
			await password.fill('wrong');
			await page.getByRole('button', { name: 'Act' }).click();
			await expect.element(page.getByRole('alert')).toHaveTextContent('No.');
			expect(page.getByRole('button', { name: 'Act' }).elements()).toEqual([]);

			await password.click();
			await userEvent.keyboard('x');
			await expect.element(page.getByRole('button', { name: 'Act' })).toBeVisible();
			expect(page.getByRole('alert').elements()).toEqual([]);
		} finally {
			fetched.mockRestore();
		}
	});
});
