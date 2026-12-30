import { createRawSnippet } from 'svelte';
import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import type { TableSort } from '$lib/domain/tableSort';
import DataTable, { type DataColumn } from './DataTable.svelte';

interface Item {
	id: string;
	name: string;
	price: string;
}
type Key = 'day' | 'price';

const text = (of: (row: Item) => string) =>
	createRawSnippet<[Item]>((row) => ({
		render: () => `<span class="block truncate">${of(row())}</span>`
	}));
const LONG = 'Prelevementassurancehabitationcontrat'.repeat(6);
const columns: DataColumn<Item>[] = [
	{ key: 'day', label: 'Day', cell: text(() => '12 Jun'), width: 'w-[120px]' },
	{ key: 'name', label: 'Name', cell: text((row) => row.name) },
	{ key: 'price', label: 'Price', cell: text((row) => row.price), width: 'w-[130px]', end: true }
];
const rows: Item[] = [
	{ id: 'a', name: 'Bakery', price: '3' },
	{ id: 'b', name: LONG, price: '5' }
];

const mount = (sort?: TableSort<Key>, given = columns) =>
	render(DataTable<Item, Key>, {
		columns: given,
		rows,
		row: (row) => ({ 'data-testid': `row-${row.id}`, class: 'bg-zinc-50' }),
		sort,
		sortable: ['day', 'price'],
		sortHref: (key) => `/transactions?sort=${key}` as const
	});
const head = (container: Element, key: string) =>
	container.querySelector<HTMLElement>(`[data-testid="${key}-header-cell"]`)!;

describe('DataTable.svelte (#1879)', () => {
	it('draws the columns in the order given', async () => {
		const { container } = await mount(undefined, [columns[2], columns[0], columns[1]]);
		const titles = [...container.querySelectorAll('th')].map((th) => th.textContent?.trim());
		expect(titles).toEqual(['Price', 'Day', 'Name']);
		const cells = [...container.querySelectorAll('[data-testid="row-a"] td')];
		expect(cells.map((td) => td.textContent?.trim())).toEqual(['3', '12 Jun', 'Bakery']);
	});

	// `aria-sort` on one title at most: the list has one order.
	it('says which column sorts, and which way', async () => {
		const { container, rerender } = await mount({ key: 'day', dir: 'desc' });
		const said = () => ['day', 'name', 'price'].map((key) => head(container, key).ariaSort);
		const glyph = (key: string) => head(container, key).querySelector('svg')?.dataset.icon;
		expect(said()).toEqual(['descending', null, null]);
		expect([glyph('day'), glyph('price')]).toEqual(['arrow-down', 'chevrons-up-down']);
		await rerender({ sort: { key: 'price', dir: 'asc' } });
		expect(said()).toEqual([null, null, 'ascending']);
		expect([glyph('day'), glyph('price')]).toEqual(['chevrons-up-down', 'arrow-up']);
	});

	it('makes a link of the titles that sort, and of no other', async () => {
		const { container } = await mount({ key: 'day', dir: 'desc' });
		const links = [...container.querySelectorAll('thead a')];
		expect(links.map((a) => a.getAttribute('href'))).toEqual([
			'/transactions?sort=day',
			'/transactions?sort=price'
		]);
		// A finger's height, and the focus and the place kept after the press.
		for (const link of links) {
			expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
			expect(link.getAttribute('data-sveltekit-reset')).toBe('false');
		}
	});

	it('holds its widths whatever a cell carries, and lets the free column cut its text', async () => {
		await page.viewport(1000, 700);
		const { container } = await mount();
		const width = (key: string) => Math.round(head(container, key).getBoundingClientRect().width);
		expect([width('day'), width('price')]).toEqual([120, 130]);
		const table = container.querySelector('table')!.getBoundingClientRect().width;
		expect(table).toBeLessThanOrEqual(container.getBoundingClientRect().width);
		expect(width('name')).toBe(Math.round(table) - 250);
	});

	it('lines a figure up with its title at the right edge', async () => {
		const { container } = await mount({ key: 'price', dir: 'asc' });
		const range = document.createRange();
		range.selectNodeContents(container.querySelector('[data-testid="row-a"] td:last-child span')!);
		const label = [...head(container, 'price').querySelector('a')!.childNodes].find((node) =>
			node.textContent?.includes('Price')
		)!;
		const title = document.createRange();
		title.selectNodeContents(label);
		const gap = title.getBoundingClientRect().right - range.getBoundingClientRect().right;
		expect(Math.abs(gap)).toBeLessThanOrEqual(1);
	});

	it('keeps the title of a column of buttons for a screen reader alone', async () => {
		const { container } = await mount(undefined, [
			columns[1],
			{ ...columns[2], key: 'actions', label: 'Actions', titleHidden: true }
		]);
		const title = head(container, 'actions');
		expect(title.textContent?.trim()).toBe('Actions');
		expect(title.querySelector('span')!.getBoundingClientRect().width).toBeLessThanOrEqual(1);
		expect(head(container, 'name').querySelector('span')).toBeNull();
	});

	it('gives a row the attributes the screen asks for', async () => {
		const { container } = await mount();
		expect(container.querySelector('[data-testid="row-b"]')?.className).toContain('bg-zinc-50');
	});
});
