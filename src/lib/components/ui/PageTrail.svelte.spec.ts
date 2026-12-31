import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import * as m from '$lib/paraglide/messages';
import type { Origin } from '$lib/navigation/origin';
import PageTrail from './PageTrail.svelte';

const history = vi.hoisted(() => ({ origin: null as Origin | null, returnTo: vi.fn() }));
vi.mock('$lib/navigation/origin', () => ({
	readOrigin: () => history.origin,
	returnTo: history.returnTo
}));

const cameFrom = (href: string, left: string | null = null) => {
	history.origin = { key: 'k', href, pathname: href.split('?')[0], left };
};
const links = () =>
	[...document.querySelectorAll('a')]
		.filter((link) => link.checkVisibility())
		.map((link) => [link.textContent?.trim(), link.getAttribute('href')]);

afterEach(() => {
	history.origin = null;
	history.returnTo.mockReset();
});

describe('a page three levels deep', () => {
	it('says where it sits, on a computer', async () => {
		await page.viewport(1280, 800);
		await render(PageTrail, { of: '/settings/pdf' });
		await expect.element(page.getByRole('navigation', { name: m.page_trail_aria() })).toBeVisible();
		expect(links()).toEqual([
			[m.account_menu_settings(), '/settings'],
			[m.settings_view_data(), '/settings?view=data']
		]);
	});

	it.each([
		['/settings/pdf', m.pdf_style_title()],
		['/admin/pdf', m.pdf_style_title()],
		['/settings/api', m.api_title()],
		['/settings/api/deletions', m.api_deletions_title()],
		['/settings/tags', m.tags_settings_heading()],
		['/settings/accounts', m.accounts_settings_heading()],
		['/settings/remembered-columns', m.settings_mappings_heading()],
		['/settings/remembered-accounts', m.settings_remembered_accounts_heading()],
		['/settings/accounts/[accountId]', m.statement_check()]
	] as const)('ends %s with its own name, which is not a link', async (of, name) => {
		await page.viewport(1280, 800);
		await render(PageTrail, { of });
		const items = [...document.querySelectorAll('nav li')];
		expect(items.at(-1)?.textContent?.trim()).toBe(name);
		expect(items.at(-1)?.querySelector('a')).toBeNull();
		expect(items.at(-1)?.querySelector('[aria-current="page"]')).not.toBeNull();
	});

	it('keeps one way back on a phone', async () => {
		await page.viewport(390, 800);
		await render(PageTrail, { of: '/settings/pdf' });
		expect(links()).toEqual([[m.account_menu_settings(), '/settings?view=data']]);
	});

	it('names the page just above when that is a page of its own', async () => {
		await page.viewport(390, 800);
		await render(PageTrail, { of: '/settings/api/deletions' });
		expect(links()).toEqual([[m.api_title(), '/settings/api']]);
	});

	it('gives way to the screen that opened it: one line, never two', async () => {
		await page.viewport(1280, 800);
		cameFrom('/transactions?q=rent');
		await render(PageTrail, { of: '/settings/pdf' });
		await expect.element(page.getByRole('link')).toBeVisible();
		expect(links()).toEqual([[m.nav_transactions(), '/transactions?q=rent']]);
	});

	it('names the export window it was opened from, also inside Settings', async () => {
		await page.viewport(1280, 800);
		cameFrom('/settings?view=data', 'export');
		await render(PageTrail, { of: '/settings/pdf' });
		await expect
			.element(page.getByRole('link', { name: m.page_trail_export(), exact: true }))
			.toHaveAttribute('href', '/settings?view=data');
		expect(links()).toHaveLength(1);
	});
});

describe('following it', () => {
	it('goes back to the screen as it was left', async () => {
		cameFrom('/reports?period=all');
		await render(PageTrail, { of: '/settings/exchange-rates' });
		const link = page.getByRole('link', { name: m.nav_reports(), exact: true });
		await userEvent.click(link);
		expect(history.returnTo).toHaveBeenCalledExactlyOnceWith(history.origin);
	});

	it('goes back to its parent too, with the tab it was on', async () => {
		cameFrom('/settings?view=account');
		await render(PageTrail, { of: '/settings/alerts' });
		await expect
			.element(page.getByRole('link', { name: m.account_menu_settings(), exact: true }))
			.toHaveAttribute('href', '/settings?view=account');
	});

	it('leaves a click for a new tab to the browser', async () => {
		cameFrom('/reports');
		await render(PageTrail, { of: '/settings/exchange-rates' });
		const link = page.getByRole('link', { name: m.nav_reports(), exact: true }).element();
		const click = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
		// The page of the test must not follow it.
		document.addEventListener('click', (event) => event.preventDefault(), { once: true });
		link.dispatchEvent(click);
		expect(history.returnTo).not.toHaveBeenCalled();
	});

	it('is a plain link to another part of the trail', async () => {
		await page.viewport(1280, 800);
		cameFrom('/settings?view=data');
		await render(PageTrail, { of: '/settings/pdf' });
		const root = page.getByRole('link', { name: m.account_menu_settings(), exact: true });
		document.addEventListener('click', (event) => event.preventDefault(), { once: true });
		await userEvent.click(root);
		expect(history.returnTo).not.toHaveBeenCalled();
		await userEvent.click(page.getByRole('link', { name: m.settings_view_data(), exact: true }));
		expect(history.returnTo).toHaveBeenCalledTimes(1);
	});
});
