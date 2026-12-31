import { createRawSnippet } from 'svelte';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

/** The gesture itself (Escape, the finger, the click it swallows) is covered by `dragHandle.svelte.spec.ts`. */
describe('DataTable.svelte, a title dragged to move its column (#1879)', () => {
	const landing = () => document.querySelector<HTMLElement>('[data-testid="column-landing"]');
	const inHand = () => document.querySelector<HTMLElement>('[data-testid="column-held"]');
	const fire = (target: EventTarget, type: string, x: number, y = 20) =>
		target.dispatchEvent(
			new PointerEvent(type, {
				bubbles: true,
				cancelable: true,
				pointerId: 1,
				isPrimary: true,
				clientX: x,
				clientY: y
			})
		);
	const box = (container: Element, key: string) => head(container, key).getBoundingClientRect();
	/** Takes a title by its middle and brings the pointer to `x`. */
	async function drag(container: Element, key: string, x: number) {
		const { left, width } = box(container, key);
		fire(head(container, key), 'pointerdown', left + width / 2);
		fire(window, 'pointermove', x);
		await expect.poll(inHand).not.toBeNull();
	}
	async function movable(given = columns) {
		await page.viewport(1000, 700);
		const onplace = vi.fn();
		const view = await render(DataTable<Item, Key>, {
			columns: given,
			rows,
			sortable: ['day', 'price'],
			sortHref: (key) => `/transactions?sort=${key}` as const,
			onplace
		});
		return { ...view, onplace };
	}

	afterEach(() => fire(window, 'pointercancel', 0));

	it('lands before the title whose first half is under the pointer, and says so with a line', async () => {
		const { container, onplace } = await movable();
		await drag(container, 'price', box(container, 'name').left + 10);
		expect(inHand()!.textContent?.trim()).toBe('Price');
		const line = landing()!.getBoundingClientRect();
		expect(Math.abs(line.left + 1 - box(container, 'name').left)).toBeLessThanOrEqual(1);
		// The whole height: what moves is a column, not a title.
		expect(line.height).toBeCloseTo(
			container.querySelector('table')!.getBoundingClientRect().height,
			0
		);
		fire(window, 'pointerup', box(container, 'name').left + 10);
		expect(onplace).toHaveBeenCalledExactlyOnceWith('price', 1);
		await expect.poll(inHand).toBeNull();
		expect(landing()).toBeNull();
	});

	it('lands last past the middle of the last title, with its line inside the table', async () => {
		const { container, onplace } = await movable();
		const { left, right, width } = box(container, 'price');
		await drag(container, 'day', left + width / 2 + 5);
		expect(landing()!.getBoundingClientRect().right).toBeLessThanOrEqual(right);
		fire(window, 'pointerup', left + width / 2 + 5);
		expect(onplace).toHaveBeenCalledExactlyOnceWith('day', 2);
	});

	it.each([
		['before the next title', () => 130],
		['over itself', () => 100]
	])('shows no line and moves nothing when it would land where it was, %s', async (_, to) => {
		const { container, onplace } = await movable();
		await drag(container, 'day', box(container, 'day').left + to());
		expect(landing()).toBeNull();
		fire(window, 'pointerup', to());
		expect(onplace).not.toHaveBeenCalled();
	});

	it('leaves everything in place when the drag is cancelled', async () => {
		const { container, onplace } = await movable();
		await drag(container, 'price', box(container, 'day').left + 5);
		expect(landing()).not.toBeNull();
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		await expect.poll(inHand).toBeNull();
		expect(onplace).not.toHaveBeenCalled();
	});

	// The index counts every column, on screen or not, since that is the order kept.
	it('counts a column that stepped aside, and never lands on it', async () => {
		const { container, onplace } = await movable([
			columns[0],
			{ ...columns[2], key: 'aside', shown: 'hidden' },
			columns[1],
			columns[2]
		]);
		await drag(container, 'price', box(container, 'name').left + 10);
		fire(window, 'pointerup', box(container, 'name').left + 10);
		expect(onplace).toHaveBeenCalledExactlyOnceWith('price', 2);
	});

	it('lands after the last title on screen, not after one that stepped aside', async () => {
		const { container, onplace } = await movable([
			...columns,
			{ ...columns[2], key: 'aside', shown: 'hidden' }
		]);
		const end = box(container, 'price').right - 5;
		await drag(container, 'day', end);
		expect(landing()!.getBoundingClientRect().left).toBeGreaterThan(end - 10);
		fire(window, 'pointerup', end);
		expect(onplace).toHaveBeenCalledExactlyOnceWith('day', 2);
	});

	it('keeps the title in the hand inside the table', async () => {
		const { container } = await movable();
		const table = container.querySelector('table')!.getBoundingClientRect();
		await drag(container, 'price', table.right + 400);
		expect(inHand()!.getBoundingClientRect().right).toBeLessThanOrEqual(table.right + 1);
		fire(window, 'pointermove', table.left - 400);
		await expect.poll(() => inHand()!.getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
	});

	it('has no handle without a screen that keeps the order', async () => {
		const { container } = await mount();
		const title = head(container, 'price');
		expect(getComputedStyle(title).cursor).not.toBe('grab');
		fire(title, 'pointerdown', 900);
		fire(window, 'pointermove', 20);
		expect(inHand()).toBeNull();
		expect(title.querySelector('[data-icon="drag"]')).toBeNull();
	});

	it('leaves the free column 180 px, and scrolls sideways past that', async () => {
		await page.viewport(1000, 700);
		const wide = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map((key) => ({
			...columns[2],
			key,
			width: 'w-[150px]'
		}));
		const { container } = await mount(undefined, [columns[1], ...wide]);
		expect(Math.round(box(container, 'name').width)).toBe(180);
		expect(Math.round(container.querySelector('table')!.getBoundingClientRect().width)).toBe(1230);
	});

	it('keeps the page still when a title for a screen reader alone is past the edge', async () => {
		await page.viewport(1000, 700);
		const wide = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map((key) => ({
			...columns[2],
			key,
			width: 'w-[150px]'
		}));
		const { container } = await mount(undefined, [
			columns[1],
			...wide,
			{ ...columns[2], key: 'actions', label: 'Actions', titleHidden: true }
		]);
		container.style.overflowX = 'auto';
		expect(container.scrollWidth).toBeGreaterThan(1000);
		expect(document.documentElement.scrollWidth).toBe(document.documentElement.clientWidth);
	});

	it('slides a column to its new place after a press, and not from the keyboard', async () => {
		const { container, rerender } = await movable();
		const moving = () =>
			container
				.querySelector('table')!
				.getAnimations({ subtree: true })
				.filter((animation) => !(animation instanceof CSSTransition)).length;
		const from = box(container, 'price').left;
		await rerender({ columns: [columns[2], columns[0], columns[1]] });
		await expect.poll(moving).toBeGreaterThan(0);
		// Each column leaves from its own old place.
		const [first] = (
			head(container, 'price').getAnimations()[0].effect as KeyframeEffect
		).getKeyframes();
		expect(parseFloat(String(first.transform).slice('translateX('.length))).toBeCloseTo(from, -1);
		await expect.poll(moving).toBe(0);
		// `focusVisible` as a key press would leave it.
		head(container, 'day')
			.querySelector('a')!
			.focus({ focusVisible: true } as FocusOptions);
		await rerender({ columns });
		await new Promise(requestAnimationFrame);
		expect(moving()).toBe(0);
	});
});
