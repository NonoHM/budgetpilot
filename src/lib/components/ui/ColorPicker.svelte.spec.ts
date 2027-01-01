import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { m } from '$lib/paraglide/messages';
import ColorPicker from './ColorPicker.svelte';

const code = () => page.getByRole('textbox', { name: m.color_picker_code() });

describe('ColorPicker', () => {
	it('gives a typed code once, whole and lowercase', async () => {
		const base = { value: '#0f766e', label: 'Colour', code: true };
		const onchange = vi.fn((value: string) => void screen.rerender({ ...base, value, onchange }));
		const screen = await render(ColorPicker, { ...base, onchange });
		await code().fill('C60');
		await userEvent.keyboard('{Enter}');
		await userEvent.tab();
		expect(onchange.mock.calls).toEqual([['#cc6600']]);
	});

	it('keeps a wrong code on screen, says the format and saves nothing', async () => {
		const onchange = vi.fn();
		await render(ColorPicker, { value: '#0f766e', label: 'Colour', code: true, onchange });
		await code().fill('#12');
		await userEvent.keyboard('{Enter}');
		await expect.element(code()).toHaveValue('#12');
		await expect.element(code()).toHaveAccessibleDescription(m.color_picker_invalid());
		expect(onchange).not.toHaveBeenCalled();
	});

	it('previews while the picker moves and saves when it closes', async () => {
		const oninput = vi.fn();
		const onchange = vi.fn();
		await render(ColorPicker, { value: '#0f766e', label: 'Colour', oninput, onchange });
		const swatch = page.getByLabelText('Colour').element() as HTMLInputElement;
		swatch.value = '#112233';
		swatch.dispatchEvent(new Event('input', { bubbles: true }));
		expect(oninput).toHaveBeenCalledWith('#112233');
		expect(onchange).not.toHaveBeenCalled();
		swatch.dispatchEvent(new Event('change', { bubbles: true }));
		expect(onchange).toHaveBeenCalledWith('#112233');
	});
});
