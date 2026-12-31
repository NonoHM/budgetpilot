import { page, userEvent } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import Collapsible from './Collapsible.svelte';

const text = (value: string) => createRawSnippet(() => ({ render: () => `<p>${value}</p>` }));
const props = { label: 'Organiser', children: text('Tout'), folded: text('Page courante') };

describe('Collapsible.svelte', () => {
	it.each([
		{ open: true, content: 'Tout', chevron: '90deg' },
		{ open: false, content: 'Page courante', chevron: 'none' }
	])(
		'says whether it is open, and shows that state ($open)',
		async ({ open, content, chevron }) => {
			const { container } = await render(Collapsible, { ...props, open, ontoggle: () => {} });
			const button = page.getByRole('button', { name: 'Organiser', exact: true });
			await expect.element(button).toHaveAttribute('aria-expanded', String(open));

			const el = button.element();
			const region = document.getElementById(el.getAttribute('aria-controls')!)!;
			expect(region.textContent?.trim()).toBe(content);
			expect(region.getAttribute('aria-labelledby')).toBe(el.id);
			// The drawn chevron points right; a quarter turn points it down.
			expect(getComputedStyle(container.querySelector('svg')!).rotate).toBe(chevron);
		}
	);

	it('calls back on a click and from the keyboard, and keeps the focus', async () => {
		const ontoggle = vi.fn();
		await render(Collapsible, { ...props, open: true, ontoggle });
		const button = page.getByRole('button', { name: 'Organiser' });
		await userEvent.click(button);
		await userEvent.keyboard('{Enter}');
		await userEvent.keyboard(' ');
		expect(ontoggle).toHaveBeenCalledTimes(3);
		expect(document.activeElement).toBe(button.element());
	});

	it('as a row of a form, names the choice made and opens from anywhere on it', async () => {
		const ontoggle = vi.fn();
		const row = { ...props, open: false, ontoggle, value: 'tout', info: 'Une aide' };
		const { container } = await render(Collapsible, row);
		const button = page.getByRole('button', { name: 'Organiser tout', exact: true });
		await expect.element(button).toHaveAttribute('aria-expanded', 'false');
		await userEvent.click(page.getByText('Organiser', { exact: true }), { force: true });
		expect(ontoggle).toHaveBeenCalledTimes(1);
		// The « i » stays its own target, above the row's.
		await userEvent.click(page.getByRole('button', { name: 'Une aide' }));
		expect(ontoggle).toHaveBeenCalledTimes(1);
		expect(container.querySelector('button button')).toBeNull();
	});

	it('gives two groups of one page their own ids', async () => {
		await render(Collapsible, { ...props, open: true, ontoggle: () => {} });
		await render(Collapsible, { ...props, label: 'Autre', open: true, ontoggle: () => {} });
		const ids = [...document.querySelectorAll('button[aria-controls]')].map((b) =>
			b.getAttribute('aria-controls')
		);
		expect(ids).toHaveLength(2);
		expect(new Set(ids).size).toBe(2);
	});

	describe('phoneOnly (#1979)', () => {
		const phone = { label: '12 à classer', children: text('Tout'), phoneOnly: true };
		const shown = () => page.getByText('Tout', { exact: true }).element().checkVisibility();
		afterEach(() => page.viewport(414, 896));

		it.each([
			{ width: 390, open: false, heading: true, content: false },
			{ width: 390, open: true, heading: true, content: true },
			{ width: 1280, open: false, heading: false, content: true }
		])('at $width, open $open', async ({ width, open, heading, content }) => {
			await page.viewport(width, 844);
			const { container } = await render(Collapsible, { ...phone, open, ontoggle: () => {} });
			expect(container.querySelector('button')!.checkVisibility()).toBe(heading);
			expect(shown()).toBe(content);
		});

		it('draws no heading when nothing is there to unfold', async () => {
			await page.viewport(390, 844);
			const { container } = await render(Collapsible, {
				...phone,
				label: '',
				open: false,
				ontoggle: () => {}
			});
			expect(container.querySelector('button')).toBeNull();
			expect(container.querySelector('[role=group]')).toBeNull();
		});
	});
});
