import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BackLink from './BackLink.svelte';

describe('BackLink.svelte', () => {
	it('is a link to the parent page, named by the parent alone', async () => {
		await render(BackLink, { href: '/settings', label: 'Settings' });

		// Name equal to the visible label (WCAG 2.5.3): a hidden « Back to » would make a voice
		// command « click Settings » miss, and the icon must not add a stray character to the name.
		const link = page.getByRole('link', { name: 'Settings', exact: true });
		await expect.element(link).toHaveAttribute('href', '/settings');
	});

	it('draws a chevron icon, hidden from assistive technology, instead of a text arrow', async () => {
		await render(BackLink, { href: '/settings', label: 'Settings' });

		const link = page.getByRole('link', { name: 'Settings', exact: true }).element();
		const icon = link.querySelector('svg');
		expect(icon?.getAttribute('aria-hidden')).toBe('true');
		expect(link.textContent?.trim()).toBe('Settings');
	});

	it('is a button that calls onclick when the parent is a step of the same page, not a URL', async () => {
		const onclick = vi.fn();
		await render(BackLink, { onclick, label: 'Columns' });

		const button = page.getByRole('button', { name: 'Columns', exact: true });
		await expect.element(button).toHaveAttribute('type', 'button');
		expect(button.element().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		await userEvent.click(button);
		expect(onclick).toHaveBeenCalledTimes(1);
	});

	it('offers a 44 px target in both dimensions', async () => {
		await render(BackLink, { href: '/settings', label: 'Réglages' });

		// The component suite loads no Tailwind, so a measured box reads the bare text (17 px); the
		// walk measures the rendered box. Same check as IconButton's spec.
		const link = page.getByRole('link', { name: 'Réglages' }).element();
		expect(link.className.split(/\s+/)).toEqual(expect.arrayContaining(['min-h-11', 'min-w-11']));
	});
});
