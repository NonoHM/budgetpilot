import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const state = vi.hoisted(() => ({ page: { data: {} as Record<string, unknown> } }));
vi.mock('$app/state', () => state);

import '../../routes/layout.css';
import { formatCents } from '$lib/money/display';
import { amountsHidden, toggleAmounts } from '$lib/money/amountsHidden.svelte';
import * as m from '$lib/paraglide/messages';
import AmountsToggle from './AmountsToggle.svelte';

afterEach(() => {
	if (amountsHidden()) toggleAmounts();
	document.cookie = 'bp-amounts=; path=/; max-age=0';
});

/** #1826 */
describe('the button that hides the amounts', () => {
	it('hides, keeps the choice in this browser, says so, and shows again', async () => {
		const { container } = await render(AmountsToggle);
		const status = page.elementLocator(
			container.querySelector('[aria-live=polite]') as HTMLElement
		);
		await expect.element(status).toHaveTextContent('');

		await page.getByRole('button', { name: m.nav_amounts_hide() }).click();
		expect(formatCents(123_456, 'en')).toBe('●●●●');
		expect(document.cookie).toContain('bp-amounts=hidden');
		await expect.element(status).toHaveTextContent(m.nav_amounts_hidden_status());

		await page.getByRole('button', { name: m.nav_amounts_show() }).click();
		expect(formatCents(123_456, 'en')).toBe('€1,234.56');
		expect(document.cookie).toContain('bp-amounts=shown');
		await expect.element(status).toHaveTextContent(m.nav_amounts_shown_status());
	});

	it('follows what another tab chose, once this one comes back to the front', async () => {
		render(AmountsToggle);
		await page.getByRole('button', { name: m.nav_amounts_hide() }).click();
		await page.getByRole('button', { name: m.nav_amounts_show() }).click();
		document.cookie = 'bp-amounts=hidden; path=/';
		document.dispatchEvent(new Event('visibilitychange'));
		await expect
			.element(page.getByRole('button', { name: m.nav_amounts_show() }))
			.toBeInTheDocument();
	});

	it('keeps its name as an icon alone, at 44 px on a phone', async () => {
		await page.viewport(390, 844);
		render(AmountsToggle, { compact: true });
		const button = page.getByRole('button', { name: m.nav_amounts_hide() });
		const { width, height } = (await button.element()).getBoundingClientRect();
		expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
	});
});
