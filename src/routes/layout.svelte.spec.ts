import { createRawSnippet } from 'svelte';
import { page } from 'vitest/browser';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

vi.mock('$app/state', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/state')>()),
	page: { url: new URL('http://localhost/'), data: {} }
}));

import './layout.css';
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

// #1575: the column stands beside the page, which keeps what it shows at the width that is left.
it('makes room for the assistant, and moves the wide breakpoints by as much', async () => {
	await page.viewport(1280, 800);
	// `xl:table-cell` is the list of transactions' own.
	const wide = createRawSnippet(() => ({
		render: () => '<p class="hidden xl:table-cell" data-wide>wide</p>'
	}));
	const data = { ...props().data, assistant: { state: 'on', host: null } } as LayoutData;
	const { container } = await render(Layout, { children: wide, data });
	const shown = () => getComputedStyle(container.querySelector('[data-wide]')!).display !== 'none';
	const room = () => {
		const { paddingLeft, paddingRight } = getComputedStyle(container.firstElementChild!);
		return [paddingLeft, paddingRight];
	};
	expect(shown()).toBe(true);
	expect(room()).toEqual(['240px', '0px']);

	await page.getByRole('button', { name: 'Assistant IA', exact: true }).click();
	await expect.element(page.getByRole('complementary', { name: 'Assistant IA' })).toBeVisible();
	// The column of pages folds to its icons, and gives back part of it.
	await vi.waitFor(() => expect(room()).toEqual(['64px', '360px']));
	expect(shown()).toBe(false);
	await page.viewport(1640, 800);
	expect(shown()).toBe(true);

	await page.getByRole('button', { name: 'Fermer' }).click();
	await page.viewport(1280, 800);
	await vi.waitFor(() => expect(room()).toEqual(['240px', '0px']));
	expect(shown()).toBe(true);
});

it('has no bubble where the assistant is switched off, nor without one', async () => {
	await page.viewport(1280, 800);
	const bubble = () => page.getByRole('button', { name: 'Assistant IA', exact: true });
	const with_ = (assistant?: object) => ({
		children,
		data: { ...props().data, ...(assistant && { assistant }) } as LayoutData
	});
	const { rerender } = await render(Layout, with_());
	await expect.element(bubble()).not.toBeInTheDocument();
	await rerender(with_({ state: 'off', host: null }));
	await expect.element(bubble()).not.toBeInTheDocument();
	await rerender(with_({ state: 'ask', host: 'ai.example.com' }));
	await expect.element(bubble()).toBeVisible();
});

it('forgets the conversation when another member signs in, or the member signs out', async () => {
	await page.viewport(1280, 800);
	const as = (email: string | null) => {
		const { data } = props();
		const user = email === null ? null : { ...data.user!, email };
		return {
			children,
			data: { ...data, user, assistant: { state: 'on', host: null } } as LayoutData
		};
	};
	vi.stubGlobal('fetch', () => new Promise(() => {}));
	try {
		const { rerender } = await render(Layout, as('a@example.com'));
		const open = () => page.getByRole('button', { name: 'Assistant IA', exact: true }).click();
		const question = () => page.getByRole('heading', { name: 'Pourquoi ?' });
		const ask = async () => {
			await page.getByRole('textbox', { name: 'Question' }).fill('Pourquoi ?');
			await page.getByRole('button', { name: 'Envoyer' }).click();
			await expect.element(question()).toBeVisible();
		};
		await open();
		await ask();
		// Read again for the same member, it stays. Past the time it takes to leave.
		await rerender(as('a@example.com'));
		await new Promise((resolve) => setTimeout(resolve, 400));
		await expect.element(question()).toBeVisible();
		for (const next of ['b@example.com', null]) {
			await rerender(as(next));
			await expect.element(question()).not.toBeInTheDocument();
			if (next === null) await rerender(as('b@example.com'));
			await open();
			await expect.element(question()).not.toBeInTheDocument();
			await ask();
		}
	} finally {
		vi.unstubAllGlobals();
	}
});
