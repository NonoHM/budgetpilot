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
	it('writes a choice in ink, also the empty one, and a hint in grey', async () => {
		const all = [{ value: '', label: 'All' }, ...options];
		const { rerender } = await render(Select, { options: all, value: '' });
		const words = () => page.getByRole('combobox').element().querySelector('span')!.className;
		expect(words()).toContain('text-zinc-900');
		await rerender({ options, value: '' });
		expect(words()).toContain('text-zinc-400');
	});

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

	it('gives a finger 44 px for each choice, and scrolls a list longer than the screen', async () => {
		await page.viewport(390, 844);
		try {
			const many = Array.from({ length: 30 }, (_, n) => ({ value: `${n}`, label: `Choix ${n}` }));
			await render(Select, { options: many, value: '0', ariaLabel: 'Liste' });
			await userEvent.click(page.getByRole('combobox', { name: 'Liste' }));
			const last = page.getByRole('option', { name: 'Choix 29' });
			await expect.element(last).toBeInTheDocument();
			expect((last.element() as HTMLElement).offsetHeight).toBeGreaterThanOrEqual(44);
			const list = () => page.getByRole('listbox').element().getBoundingClientRect();
			await userEvent.keyboard('{End}');
			await vi.waitFor(() =>
				expect(last.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(list().bottom)
			);
			expect(list().top).toBeGreaterThanOrEqual(0);
			expect(list().bottom).toBeLessThanOrEqual(844);
		} finally {
			await page.viewport(1280, 800);
		}
	});
});
