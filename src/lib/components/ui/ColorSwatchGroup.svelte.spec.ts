import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import ColorSwatchGroup from './ColorSwatchGroup.svelte';

const options = [
	{ value: 'clay', label: 'Clay', class: 'bg-[#9f4949]' },
	{ value: 'ochre', label: 'Ochre', class: 'bg-[#9c4f29]' },
	{ value: 'olive', label: 'Olive', class: 'bg-[#6e6b00]' }
];

const show = (selected = 'ochre') =>
	render(ColorSwatchGroup, { name: 'colorToken', options, selected, ariaLabelledby: 'title' });
const swatch = (name: string) => page.getByRole('radio', { name });

describe('ColorSwatchGroup', () => {
	// The design's rule: « Lagoon », never « colour 4 ».
	it('names every colour, and checks the one in use alone', async () => {
		await show();
		for (const { label } of options) await expect.element(swatch(label)).toBeInTheDocument();
		await expect.element(swatch('Ochre')).toBeChecked();
		expect(page.getByRole('radio', { checked: true }).elements()).toHaveLength(1);
	});

	it('is one stop of Tab, from which the arrows choose', async () => {
		await show();
		await userEvent.tab();
		await expect.element(swatch('Ochre')).toHaveFocus();
		await userEvent.keyboard('{ArrowRight}');
		await expect.element(swatch('Olive')).toBeChecked();
		await userEvent.tab();
		expect(document.activeElement?.matches('input[type="radio"]')).toBe(false);
	});

	it('sends the choice under the name given, and nothing before the form is sent', async () => {
		const { container } = await show();
		const form = document.createElement('form');
		let sent = 0;
		form.addEventListener('submit', () => (sent += 1));
		form.append(...container.childNodes);
		container.append(form);
		await swatch('Clay').click();
		expect(new FormData(form).get('colorToken')).toBe('clay');
		expect(sent).toBe(0);
	});

	it('is reached by the keyboard when the colour stored is not in the palette', async () => {
		await show('written-by-an-older-release');
		await userEvent.tab();
		await expect.element(swatch('Clay')).toHaveFocus();
	});

	it('gives each colour a target of 44 px, none over another', async () => {
		await show();
		const boxes = options.map(({ label }) => swatch(label).element().getBoundingClientRect());
		expect(boxes.map(({ width, height }) => [width, height])).toEqual(options.map(() => [44, 44]));
		expect(boxes[1].left).toBeGreaterThanOrEqual(boxes[0].right);
	});
});
