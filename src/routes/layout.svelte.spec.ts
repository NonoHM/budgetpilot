import { createRawSnippet } from 'svelte';
import { page } from 'vitest/browser';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/state')>()),
	page: { url: new URL('http://localhost/'), data: {} }
}));

import Layout from './+layout.svelte';
import type { LayoutData } from './$types';

const user = { email: 'user@example.com', role: 'USER' };
const children = createRawSnippet(() => ({ render: () => '<p>content</p>' }));
const props = (alertCount?: Promise<number>, signedIn = true) => ({
	children,
	data: { user: signedIn ? user : null, alertCount } as unknown as LayoutData
});

// #1458: the count arrives after the page, once per navigation.
it('keeps the last alert count until the newest one is in, and drops an overtaken one', async () => {
	await page.viewport(1280, 800);
	const bell = (name: string) => page.getByRole('link', { name, exact: true });
	const { rerender } = await render(Layout, props(Promise.resolve(3)));
	await expect.element(bell('Alertes, 3 non lues')).toBeVisible();

	let slow = (_: number) => {};
	await rerender(props(new Promise((resolve) => (slow = resolve))));
	await expect.element(bell('Alertes, 3 non lues')).toBeVisible();

	await rerender(props(Promise.resolve(2)));
	await expect.element(bell('Alertes, 2 non lues')).toBeVisible();
	slow(9);
	await new Promise((resolve) => setTimeout(resolve, 50));
	await expect.element(bell('Alertes, 2 non lues')).toBeVisible();

	// Signed out, then in again as someone else: never the first member's number.
	await rerender(props(undefined, false));
	await rerender(props(new Promise(() => {})));
	await expect.element(bell('Alertes')).toBeVisible();
});

// #909: with no Accept-Language the server writes lang="en", and a French browser draws French.
it('names the language the page is drawn in', async () => {
	document.documentElement.lang = 'en';
	await render(Layout, props());
	await vi.waitFor(() => expect(document.documentElement.lang).toBe('fr'));
});
