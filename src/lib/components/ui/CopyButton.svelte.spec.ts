import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import CopyButton from './CopyButton.svelte';

/** #1523: a copy the browser refuses is tried another way, then said, never swallowed. */
describe('CopyButton', () => {
	afterEach(() => vi.restoreAllMocks());

	const copy = page.getByRole('button', { name: 'Copier le jeton' });
	const press = async () => {
		await render(CopyButton, { value: 'the value', 'aria-label': 'Copier le jeton' });
		await userEvent.click(copy);
	};
	const refuseClipboard = () =>
		vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('no'));

	it('selects the value for the older command when there is no clipboard', async () => {
		refuseClipboard();
		let selected = '';
		vi.spyOn(document, 'execCommand').mockImplementation(() => {
			const field = document.activeElement as HTMLTextAreaElement;
			selected = field.value.slice(field.selectionStart, field.selectionEnd);
			return true;
		});
		await press();
		await vi.waitFor(() => expect(selected).toBe('the value'));
		await expect.element(copy).toHaveFocus();
		expect(document.querySelector('textarea')).toBeNull();
		await expect.element(page.getByRole('status')).not.toBeInTheDocument();
	});

	it('says so when neither way works', async () => {
		refuseClipboard();
		vi.spyOn(document, 'execCommand').mockReturnValue(false);
		await press();
		await expect.element(page.getByRole('status')).toHaveTextContent('Copie impossible.');
	});

	it('says so as an icon too, where the eye can see it', async () => {
		refuseClipboard();
		vi.spyOn(document, 'execCommand').mockReturnValue(false);
		await render(CopyButton, { value: 'x', iconOnly: true, label: 'Copier' });
		await userEvent.click(page.getByRole('button', { name: 'Copier' }));
		await expect.element(page.getByRole('status')).toBeVisible();
		expect(page.getByRole('status').element().classList).not.toContain('sr-only');
	});
});
