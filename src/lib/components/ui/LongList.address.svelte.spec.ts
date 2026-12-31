import { createRawSnippet } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { beforeEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

/** The address as SvelteKit moves it: `goto` lands after a while, and the page follows. */
const nav = vi.hoisted(() => ({
	land: (_href: string) => {},
	delay: 0,
	went: [] as string[],
	landings: [] as ReturnType<typeof setTimeout>[]
}));
vi.mock('$app/state', async () => {
	const { createSubscriber } = await import('svelte/reactivity');
	let url = new URL('http://localhost/list');
	let moved = () => {};
	const subscribe = createSubscriber((update) => {
		moved = update;
	});
	nav.land = (href) => {
		url = new URL(href, url);
		moved();
	};
	return {
		page: {
			get url() {
				subscribe();
				return url;
			}
		}
	};
});
vi.mock('$app/navigation', () => ({
	goto: async (href: string) => {
		nav.went.push(href);
		nav.landings.push(setTimeout(() => nav.land(href), nav.delay));
	}
}));

import { pageOf } from '$lib/domain/paging';
import LongList from './LongList.svelte';

const children = createRawSnippet(() => ({ render: () => '<p>the rows</p>' }));
const field = () => page.getByRole('searchbox');

beforeEach(async () => {
	// An address still on its way when a test ends must not reach the next one (#1937).
	nav.landings.splice(0).forEach(clearTimeout);
	nav.land('/list');
	nav.delay = 0;
	nav.went = [];
	await render(LongList, { paging: pageOf(120, null), count: '120', children, search: 'Name' });
});

it('leaves the space typed before the next word', async () => {
	await userEvent.type(field(), 'rent ');
	await vi.waitFor(() => expect(nav.went).toEqual(['/list?q=rent']));
	await new Promise((done) => setTimeout(done, 50));
	await userEvent.type(field(), 'car');
	await expect.element(field()).toHaveValue('rent car');
	await vi.waitFor(() => expect(nav.went.at(-1)).toBe('/list?q=rent+car'));
});

it('keeps what is typed while an earlier search is on its way', async () => {
	nav.delay = 200;
	await userEvent.type(field(), 'ren');
	await vi.waitFor(() => expect(nav.went).toEqual(['/list?q=ren']));
	await userEvent.type(field(), 't');
	await vi.waitFor(() => expect(nav.went.at(-1)).toBe('/list?q=rent'));
	await new Promise((done) => setTimeout(done, nav.delay + 50));
	await expect.element(field()).toHaveValue('rent');
});

it('follows an address that something else moved', async () => {
	await userEvent.type(field(), 'rent');
	await vi.waitFor(() => expect(nav.went).toEqual(['/list?q=rent']));
	await new Promise((done) => setTimeout(done, 50));
	nav.land('/list');
	await expect.element(field()).toHaveValue('');
	await new Promise((done) => setTimeout(done, 400));
	expect(nav.went).toHaveLength(1);
});

it('sends along with Enter all that was chosen, but not the page', async () => {
	nav.land('/list?folded=1&sort=name:desc&page=3&preview=1');
	await vi.waitFor(() =>
		expect(
			[...document.querySelectorAll<HTMLInputElement>('form[role=search] [type=hidden]')].map(
				({ name, value }) => `${name}=${value}`
			)
		).toEqual(['folded=1', 'sort=name:desc'])
	);
});
