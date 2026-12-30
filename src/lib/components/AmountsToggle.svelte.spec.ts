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
	const button = () => page.getByRole('button', { name: m.nav_discreet_mode() });

	it('hides, keeps the choice in this browser, says it is on, and shows again', async () => {
		render(AmountsToggle);
		await expect.element(button()).toHaveAttribute('aria-pressed', 'false');

		await button().click();
		expect(formatCents(123_456, 'en')).toBe('●●●●');
		expect(document.cookie).toContain('bp-amounts=hidden');
		await expect.element(button()).toHaveAttribute('aria-pressed', 'true');

		await button().click();
		expect(formatCents(123_456, 'en')).toBe('€1,234.56');
		expect(document.cookie).toContain('bp-amounts=shown');
		await expect.element(button()).toHaveAttribute('aria-pressed', 'false');
	});

	it('follows what another tab chose, once this one comes back to the front', async () => {
		render(AmountsToggle);
		await button().click();
		await button().click();
		document.cookie = 'bp-amounts=hidden; path=/';
		document.dispatchEvent(new Event('visibilitychange'));
		await expect.element(button()).toHaveAttribute('aria-pressed', 'true');
	});

	it('keeps its name as an icon alone, at 44 px on a phone', async () => {
		await page.viewport(390, 844);
		render(AmountsToggle, { compact: true });
		const { width, height } = (await button().element()).getBoundingClientRect();
		expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
	});
});
