import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import AddTransactionDialog from './AddTransactionDialog.svelte';

const props = { open: true, categories: ['Loisirs'], currency: 'EUR', result: null };

describe('AddTransactionDialog', () => {
	it('closes once the transaction is added, and stays open on a refusal', async () => {
		const { rerender } = await render(AddTransactionDialog, props);
		const dialog = page.getByRole('dialog', { name: m.dashboard_manual_modal_title() });
		await rerender({ result: { createTransactionError: 'Montant invalide.' } });
		await expect.element(dialog.getByText('Montant invalide.')).toBeVisible();

		await rerender({ result: { createTransactionSuccess: true } });
		await expect.poll(() => dialog.elements().length).toBe(0);
	});

	it('opens again without the refusal of the entry that was given up', async () => {
		const { rerender } = await render(AddTransactionDialog, props);
		await rerender({ result: { createTransactionError: 'Montant invalide.' } });
		await userEvent.click(page.getByRole('button', { name: m.common_cancel() }));
		await rerender({ open: true });
		await expect
			.element(page.getByRole('dialog', { name: m.dashboard_manual_modal_title() }))
			.toBeVisible();
		expect(page.getByText('Montant invalide.').elements()).toHaveLength(0);
	});
});
