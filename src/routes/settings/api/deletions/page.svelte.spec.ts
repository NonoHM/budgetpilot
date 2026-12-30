import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/settings/api/deletions') }));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), afterNavigate: vi.fn() }));
vi.mock('$lib/forms/enhance', () => ({ enhance: () => {} }));

import '../../../layout.css';
import { pageOf } from '$lib/domain/paging';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';

const due = new Date('2026-12-20T09:00:00.000Z');
const token = (tokenId: string, count: number) => ({
	tokenId,
	tokenName: `script ${tokenId}`,
	count,
	from: due,
	newest: due
});
const row = (n: number, kind = 'tags') => ({
	id: `row${n}`,
	kind,
	label: `Holiday ${n}`,
	tokenName: 'script a',
	dueAt: due
});
const show = (query: string, data: object) => {
	at.url = new URL(`http://localhost/settings/api/deletions${query}`);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return render(Page, { data: data as any, form: null, params: {} });
};
const many = {
	deletions: Array.from({ length: 50 }, (_, n) => row(n)),
	paging: pageOf(1200, null),
	tokens: [token('a', 1000), token('b', 200)],
	kinds: ['budgets', 'tags']
};
const button = (name: string) => page.getByRole('button', { name, exact: true });

/** #1804 */
describe('/settings/api/deletions', () => {
	beforeEach(() => page.viewport(1280, 800));

	it.each([
		[390, false],
		[1280, true]
	])('shows a long list at %i, in a table: %s', async (width, table) => {
		await page.viewport(width, 844);
		await show('', many);
		await expect
			.element(page.getByText(m.api_deletions_count_other({ count: '1 200' })))
			.toBeVisible();
		await expect.element(page.getByRole('searchbox')).toBeVisible();
		await expect.element(button(m.api_keep_all())).toBeVisible();
		expect(page.getByRole('table').query() !== null).toBe(table);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		await expect
			.element(page.getByRole('button', { name: m.api_keep_aria({ name: 'Holiday 0' }) }))
			.toBeVisible();
	});

	it('keeps what is found, and posts the filter with it', async () => {
		const { container } = await show('?kind=tags&page=2', {
			...many,
			paging: pageOf(60, '2')
		});
		await expect.element(button(m.api_keep_found({ count: '60' }))).toBeVisible();
		expect(button(m.api_keep_all()).query()).toBeNull();
		const posts = [...container.querySelectorAll<HTMLFormElement>('form[method="POST" i]')];
		expect(posts.map((form) => form.getAttribute('action'))).toEqual([
			'?kind=tags&page=2&/keep',
			'?kind=tags&page=2&/keep'
		]);
	});

	it('shows a short list with nothing to search or filter', async () => {
		await show('', {
			deletions: [row(1)],
			paging: pageOf(1, null),
			tokens: [token('a', 1)],
			kinds: ['tags']
		});
		await expect.element(page.getByText(m.api_deletions_count_one())).toBeVisible();
		expect(page.getByRole('searchbox').query()).toBeNull();
		expect(page.getByLabelText(m.api_deletions_kind(), { exact: true }).query()).toBeNull();
		expect(button(m.api_keep_all()).query()).toBeNull();
	});

	it('leaves the search there once it was, however few are left', async () => {
		const few = {
			deletions: [row(1)],
			paging: pageOf(1, null),
			tokens: [token('a', 3)],
			kinds: ['tags']
		};
		const { rerender } = await show('?q=holiday', few);
		await expect.element(page.getByRole('searchbox')).toBeVisible();
		at.url = new URL('http://localhost/settings/api/deletions');
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		await rerender({ data: { ...few } as any });
		await expect.element(page.getByRole('searchbox')).toBeVisible();
	});

	it('says that nothing waits', async () => {
		await show('?q=x', { deletions: [], paging: pageOf(0, null), tokens: [], kinds: [] });
		await expect.element(page.getByText(m.api_deletions_none())).toBeVisible();
	});
});
