import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import Select from './Select.svelte';

const options = [
	{ value: 'a', label: 'Alpha' },
	{ value: 'b', label: 'Beta' }
];

describe('Select.svelte', () => {
	// The dialog, the sheet or the panel around it listens on the window, and closes on Escape.
	it('keeps an Escape for itself while its list is open, and leaves the next one', async () => {
		const around = vi.fn((event: KeyboardEvent) => event.key);
		await render(Select, { options, value: 'a', ariaLabel: 'Choix' });
		const trigger = page.getByRole('combobox', { name: 'Choix' });
		window.addEventListener('keydown', around);
		try {
			await userEvent.click(trigger);
			await expect.element(page.getByRole('listbox')).toBeVisible();
			await userEvent.keyboard('{Escape}');
			await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
			expect(around).not.toHaveBeenCalled();
			await expect.element(trigger).toHaveFocus();
			await expect.element(trigger).toHaveTextContent('Alpha');
			await userEvent.keyboard('{Escape}');
			expect(around).toHaveReturnedWith('Escape');
		} finally {
			window.removeEventListener('keydown', around);
		}
	});
});
