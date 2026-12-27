import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';

const { invalidateAll } = vi.hoisted(() => ({ invalidateAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({ invalidateAll }));

const { ReauthDialog } = await import('./reauthDialog.svelte');

/** #1523: what a refusal offers next follows the field the action says it refused. */
describe('ReauthDialog, after a refusal', () => {
	afterEach(() => document.body.replaceChildren());

	async function refused(data: Record<string, unknown>) {
		document.body.innerHTML =
			'<form><input name="name" value="  "><input name="currentPassword" value="secret"></form>';
		const close = vi.fn();
		const dialog = new ReauthDialog(() => 'tokenError', close);
		dialog.formEl = document.querySelector('form');
		const formData = new FormData(dialog.formEl!);
		const settle = await dialog.submit({ formData } as never);
		await settle!({ result: { type: 'failure', status: 400, data }, update: vi.fn() } as never);
		const [name, password] = document.querySelectorAll('input');
		return { dialog, close, name, password };
	}

	it('goes back to the named field, and keeps the password', async () => {
		const { dialog, name, password } = await refused({ tokenError: 'No name', field: 'name' });
		dialog.error?.onAction();
		await tick();
		await expect.poll(() => document.activeElement).toBe(name);
		expect(password.value).toBe('secret');
	});

	it('goes back to the password, emptied, when none is named', async () => {
		const { dialog, password } = await refused({ tokenError: 'Wrong password' });
		dialog.error?.onAction();
		await expect.poll(() => document.activeElement).toBe(password);
		expect(password.value).toBe('');
	});

	it('only closes when no field can change the answer', async () => {
		const { dialog, close } = await refused({ tokenError: 'Twenty already', field: null });
		expect(dialog.error).toMatchObject({ message: 'Twenty already', actionLabel: 'Fermer' });
		dialog.error?.onAction();
		await expect.poll(() => close.mock.calls.length).toBe(1);
	});
});
