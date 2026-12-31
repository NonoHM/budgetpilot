import { createRawSnippet } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const at = vi.hoisted(() => ({ url: new URL('http://localhost/list') }));
const goto = vi.hoisted(() => vi.fn(async (_href: string, _options: object) => {}));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', () => ({ goto }));

import '../../../routes/layout.css';
import { pageOf } from '$lib/domain/paging';
import * as m from '$lib/paraglide/messages';
import LongList from './LongList.svelte';

const children = createRawSnippet(() => ({ render: () => '<p>the rows</p>' }));
const kind = {
	name: 'kind',
	label: 'Kind',
	options: [
		{ value: '', label: 'All kinds' },
		{ value: 'tags', label: 'Tags' }
	]
};
const show = (query = '', counted = 120, extra: object = {}) => {
	at.url = new URL(`http://localhost/list${query}`);
	return render(LongList, {
		paging: pageOf(counted, at.url.searchParams.get('page')),
		count: `${counted} rows`,
		children,
		...extra
	});
};
const link = (name: string) => page.getByRole('link', { name }).first();
const wentTo = () => goto.mock.calls.map(([href]) => href);

describe('LongList.svelte', () => {
	beforeEach(async () => {
		goto.mockClear();
		await page.viewport(390, 844);
	});

	it('shows the rows and their count, and nothing to search or turn on a short list', async () => {
		await show('', 3);
		await expect.element(page.getByText('3 rows')).toBeVisible();
		await expect.element(page.getByText('the rows')).toBeVisible();
		expect(page.getByRole('searchbox').query()).toBeNull();
		expect(page.getByRole('navigation').query()).toBeNull();
	});

	it('draws the search from the eleventh row, and leaves it there once drawn', async () => {
		const field = () => page.getByRole('searchbox').query();
		const { rerender } = await show('', 10, { search: 'Name' });
		expect(field()).toBeNull();
		await rerender({ paging: pageOf(11, null) });
		await expect.element(page.getByRole('searchbox', { name: 'Name' })).toBeVisible();
		await rerender({ paging: pageOf(2, null) });
		expect(field()).not.toBeNull();
	});

	it('turns the page and keeps what was asked', async () => {
		await show('?q=rent&kind=tags&page=2');
		await expect
			.element(page.getByText(m.common_page_of({ page: 2, pages: 3 })).last())
			.toBeVisible();
		await expect
			.element(link(m.transactions_previous()))
			.toHaveAttribute('href', '/list?q=rent&kind=tags&page=1');
		await expect
			.element(link(m.transactions_next()))
			.toHaveAttribute('href', '/list?q=rent&kind=tags&page=3');
	});

	it('searches once typing stops, from the first page, and leaves the filter', async () => {
		await show('?kind=tags&page=2', 120, { search: 'Name', filters: [kind] });
		await userEvent.type(page.getByRole('searchbox', { name: 'Name' }), 'été');
		expect(goto).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(goto).toHaveBeenCalled());
		expect(wentTo()).toEqual(['/list?kind=tags&q=%C3%A9t%C3%A9']);
		// Where the reader types must stay, and « back » must not replay each letter.
		expect(goto.mock.calls[0][1]).toEqual({ reset: false, replace: true });
	});

	it('filters from the first page, and the first choice lifts the filter', async () => {
		await show('?q=rent&page=2', 120, { search: 'Name', filters: [kind] });
		await page.getByLabelText('Kind', { exact: true }).click();
		await page.getByRole('option', { name: 'Tags' }).click();
		await vi.waitFor(() => expect(wentTo()).toEqual(['/list?q=rent&kind=tags']));
		await page.getByLabelText('Kind', { exact: true }).click();
		await page.getByRole('option', { name: 'All kinds' }).click();
		await vi.waitFor(() => expect(wentTo().at(-1)).toBe('/list?q=rent'));
	});

	it('says when nothing is found and gives the way out, also with no control left', async () => {
		await show('?kind=tags', 0);
		await expect.element(page.getByText(m.common_combobox_no_results())).toBeVisible();
		await expect.element(link(m.common_filters_clear())).toHaveAttribute('href', '/list');
	});

	it('speaks of the search when only words were asked, on a target a thumb reaches', async () => {
		await show('?q=rent&page=2', 0);
		const out = link(m.common_search_clear_aria());
		await expect.element(out).toHaveAttribute('href', '/list');
		expect(out.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	});

	it('goes on past the last page it counted', async () => {
		await show('?page=200', 10_001);
		await expect
			.element(page.getByText(m.common_page_of_more({ page: 200, pages: 200 })).last())
			.toBeVisible();
	});

	const orders = [
		{ value: '', label: 'Newest' },
		{ value: 'name:asc', label: 'A to Z' }
	];
	const order = (label: string) =>
		page.getByRole('combobox', { name: m.transactions_sort_aria({ order: label }) });

	it('says the order on a phone, and starts a new one at the first page', async () => {
		await show('?q=rent&page=2', 120, { orders });
		await order('Newest').click();
		await page.getByRole('option', { name: 'A to Z' }).click();
		await vi.waitFor(() => expect(wentTo()).toEqual(['/list?q=rent&sort=name%3Aasc']));
	});

	it('leaves the order to the titles of the table from lg', async () => {
		await page.viewport(1280, 900);
		await show('', 120, { orders });
		expect(order('Newest').query()).toBeNull();
	});

	it('does not take an order for a filter', async () => {
		await show('?sort=name:asc', 3, { orders, search: 'Name' });
		expect(page.getByRole('searchbox').query()).toBeNull();
	});

	it.each([
		[25, false],
		[26, true]
	])('offers the size of a page past the smallest one (%i rows)', async (counted, offered) => {
		await show('', counted, { size: 25 });
		const control = page.getByRole('combobox', { name: m.table_rows_per_page_aria({ count: 25 }) });
		expect(control.query() !== null).toBe(offered);
	});
});
