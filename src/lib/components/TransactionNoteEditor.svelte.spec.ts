import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import { MAX_NOTE_LENGTH } from '$lib/domain/transactionNote';
import TransactionNoteEditor from './TransactionNoteEditor.svelte';

const props = (over: object = {}) => ({
	transactionId: 'tx-1',
	note: 'Loyer\nde juillet' as string | null,
	action: '/transactions?selected=tx-1&/saveNote',
	enhanceSubmit: () => {},
	...over
});
const field = () => page.getByRole('textbox', { name: 'Note' });
const save = () => page.getByRole('button', { name: 'Enregistrer' });

describe('TransactionNoteEditor', () => {
	it('offers to save only what changed', async () => {
		await render(TransactionNoteEditor, props());
		await expect.element(field()).toHaveValue('Loyer\nde juillet');
		await expect.element(save()).toBeDisabled();
		await userEvent.fill(field(), 'Loyer');
		await expect.element(save()).toBeEnabled();
		await userEvent.fill(field(), 'Loyer\nde juillet ');
		await expect.element(save()).toBeDisabled();
	});

	it('counts a stored Windows line break as the one the field shows', async () => {
		await render(TransactionNoteEditor, props({ note: 'a\r\nb' }));
		await expect.element(save()).toBeDisabled();
	});

	it('keeps the words typed while the save was on its way', async () => {
		const { rerender } = await render(TransactionNoteEditor, props({ note: null }));
		await userEvent.fill(field(), 'Loyer payé');
		await rerender(props({ note: 'Loyer' }));
		await expect.element(field()).toHaveValue('Loyer payé');
		await expect.element(save()).toBeEnabled();
	});

	it('shows a note written elsewhere, when nothing is being typed', async () => {
		const { rerender } = await render(TransactionNoteEditor, props());
		await rerender(props({ note: 'autre' }));
		await expect.element(field()).toHaveValue('autre');
	});

	it('never carries the words typed on one transaction to the next', async () => {
		const { rerender } = await render(TransactionNoteEditor, props({ note: null }));
		await userEvent.fill(field(), 'brouillon');
		await rerender(props({ transactionId: 'tx-2', note: null }));
		await expect.element(field()).toHaveValue('');
	});

	it('says the room left near the end only, and grows with the lines', async () => {
		const { container } = await render(TransactionNoteEditor, props({ note: 'x'.repeat(399) }));
		expect(container.textContent).not.toContain('restants');
		await userEvent.fill(field(), 'x'.repeat(400));
		await expect
			.element(page.getByText(`${MAX_NOTE_LENGTH - 400} caractères restants`))
			.toBeVisible();
		await userEvent.fill(field(), 'ligne');
		const short = field().element().clientHeight;
		await userEvent.fill(field(), 'ligne\n'.repeat(6));
		expect(field().element().clientHeight).toBeGreaterThan(short);
	});
});
