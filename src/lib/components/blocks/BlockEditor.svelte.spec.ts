import { page, userEvent } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import { arrangeable, type BlockLayout } from '$lib/domain/blockLayout';
import * as m from '$lib/paraglide/messages';
import type { BlockDescriptions } from './BlockCatalogue.svelte';
import BlockEditor from './BlockEditor.svelte';

/** A page of its own: nothing here knows the dashboard. */
const model = arrangeable({
	recent: { main: true, min: 2, h: 6 },
	types: { main: true, min: 1, h: 2 },
	goals: { main: false, min: 2, h: 4 },
	bills: { main: false, min: 2, h: 4 }
});
type Name = (typeof model.names)[number];
type Layout = BlockLayout<Name>;
const blocks: BlockDescriptions<Name> = {
	recent: { label: 'Recent', icon: 'transactions', group: 'Activity' },
	types: { label: 'Types', icon: 'pie', group: 'Activity' },
	goals: { label: 'Goals', icon: 'net-worth', group: 'Plans' },
	bills: { label: 'Bills', icon: 'upcoming-bills', group: 'Plans' }
};
const START = model.stored(null);

async function open({ stacked = false, given = START }: { stacked?: boolean; given?: Layout }) {
	await page.viewport(stacked ? 390 : 1280, 900);
	const onsaved = vi.fn();
	const oncancel = vi.fn();
	const { container } = await render(BlockEditor<Name>, {
		page: model,
		layout: given,
		blocks,
		rows: {},
		stacked,
		lead: createRawSnippet(() => ({ render: () => '<p>Lead</p>' })),
		block: createRawSnippet<[Name, number]>((name) => ({
			render: () => `<div class="bg-white">${name()}</div>`
		})),
		onsaved,
		oncancel
	});
	const draft = (): Layout =>
		JSON.parse(container.querySelector<HTMLInputElement>('input[name="layout"]')!.value);
	/** « goals 0+7 » in the order of the page. */
	const tiles = () => draft().grid?.map(({ name, x, w }) => `${name} ${x}+${w}`) ?? null;
	const card = (name: Name) =>
		container.querySelector<HTMLElement>(`[data-block="${name}"] [data-tile]`)!;
	return { container, onsaved, oncancel, draft, tiles, card };
}
const button = (name: string) => page.getByRole('button', { name, exact: true });
const said = (container: Element) => container.querySelector('p[aria-live]')!.textContent;

const pointer = (type: string, x: number, y: number) =>
	new PointerEvent(type, {
		bubbles: true,
		cancelable: true,
		pointerId: 1,
		isPrimary: true,
		pointerType: 'mouse',
		clientX: x,
		clientY: y
	});
/** Pressed in its middle and carried, still held. */
async function carry(from: Element, to: { x: number; y: number }) {
	const at = from.getBoundingClientRect();
	const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
	from.dispatchEvent(pointer('pointerdown', x, y));
	for (const part of [0.5, 1]) {
		dispatchEvent(pointer('pointermove', x + (to.x - x) * part, y + (to.y - y) * part));
		await new Promise(requestAnimationFrame);
	}
}
const release = () => dispatchEvent(pointer('pointerup', 0, 0));
const middle = (element: Element) => {
	const { x, y, width, height } = element.getBoundingClientRect();
	return { x: x + width / 2, y: y + height / 2 };
};

beforeEach(() => vi.unstubAllGlobals());
afterEach(async () => {
	document.documentElement.className = '';
	await page.viewport(414, 896);
});

describe('on the page itself', () => {
	it('changes nothing by opening', async () => {
		const { draft } = await open({});
		expect(draft()).toEqual(START);
	});

	it('moves and sizes a block from the keyboard, says where it is and keeps the focus', async () => {
		const { container, tiles, card, draft } = await open({});
		card('goals').focus();
		await userEvent.keyboard('{ArrowLeft}');
		await expect.poll(tiles).toEqual(['goals 0+7', 'bills 7+5', 'recent 0+7', 'types 0+7']);
		expect(said(container)).toBe(
			m.layout_status({
				name: 'Goals',
				state: m.layout_tile_state({ column: 1, row: 1, w: 7, h: 4 })
			})
		);
		await userEvent.keyboard('{Shift>}{ArrowRight}{ArrowDown}{/Shift}');
		await expect.poll(() => draft().grid![0]).toEqual({ name: 'goals', x: 0, w: 8, h: 5 });
		expect(document.activeElement).toBe(card('goals'));
	});

	it('does the same from the settings of a block, with buttons alone', async () => {
		const { draft } = await open({});
		(button(m.layout_settings({ name: 'Goals' })).element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		await button(m.layout_move_left()).click();
		await button(m.layout_wider()).click();
		await button(m.layout_taller()).click();
		expect(draft().grid![0]).toEqual({ name: 'goals', x: 0, w: 8, h: 5 });
		await expect.element(button(m.layout_move_up())).toHaveAttribute('aria-disabled', 'true');
	});

	it('drags a block to another place, kept only once released', async () => {
		const { draft, tiles, card } = await open({});
		await carry(card('bills'), middle(card('recent')));
		expect(draft()).toEqual(START);
		release();
		await expect.poll(tiles).toContain('bills 0+7');
	});

	it('puts everything back when Escape ends a drag', async () => {
		const { draft, card } = await open({});
		await carry(card('bills'), middle(card('recent')));
		dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
		release();
		expect(draft()).toEqual(START);
		// Nothing of the drag stays on the page.
		await expect.poll(() => document.documentElement.className).toBe('');
	});

	it('stays the default page when a drag ends where it began, and keeps the focus on the block', async () => {
		const { draft, card } = await open({});
		card('goals').focus();
		const at = middle(card('goals'));
		await carry(card('goals'), { x: at.x + 6, y: at.y });
		release();
		await new Promise(requestAnimationFrame);
		expect(draft()).toEqual(START);
		card('recent').focus();
		const under = card('bills').getBoundingClientRect();
		await carry(card('recent'), { x: under.x + 60, y: under.bottom + 200 });
		release();
		await expect.poll(() => draft().grid?.at(-1)?.name).toBe('recent');
		await expect.poll(() => document.activeElement).toBe(card('recent'));
	});

	it('takes the edge two blocks share, for both', async () => {
		const { container, tiles } = await open({});
		const edge = container.querySelector('[data-block="recent"] .-right-2.w-4')!;
		const { x, y } = middle(edge);
		await carry(edge, { x: x + container.querySelector('ul')!.clientWidth / 12, y });
		release();
		await expect.poll(() => tiles()?.slice(0, 2)).toEqual(['recent 0+8', 'goals 8+4']);
	});
});

describe('the panel of blocks', () => {
	/** Open and still: it slides in, and a place measured on the way is wrong a moment later. */
	async function openPanel() {
		await page.getByRole('button', { name: m.layout_add_block() }).click();
		await Promise.all(document.getAnimations().map((animation) => animation.finished));
	}
	const without: Layout = { ...START, hidden: ['bills'] };

	it('is closed at first, and gives the focus back when Escape closes it', async () => {
		const { container } = await open({});
		expect(container.querySelector('aside')).toBeNull();
		await openPanel();
		await expect.element(page.getByRole('heading', { name: m.layout_add_block() })).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		await expect.element(button(m.layout_add_block())).toHaveFocus();
	});

	it('sorts the blocks under headings that fold, and counts what each one can add', async () => {
		const { container } = await open({ given: without });
		await openPanel();
		const add = button(m.layout_add({ name: 'Bills' }));
		await expect.element(add).toBeInTheDocument();
		const panel = container.querySelector('aside')!;
		const text = panel.textContent!;
		expect(
			['Activity', 'Recent', 'Types', 'Plans', 'Goals', 'Bills'].map((word) => text.indexOf(word))
		).toEqual(
			[...['Activity', 'Recent', 'Types', 'Plans', 'Goals', 'Bills']]
				.map((word) => text.indexOf(word))
				.sort((a, b) => a - b)
		);
		const plans = panel.querySelectorAll<HTMLElement>('[aria-expanded]')[1];
		expect(plans.textContent).toMatch(/Plans\s*1/);
		plans.click();
		await expect.element(add).not.toBeInTheDocument();
		expect(plans.getAttribute('aria-expanded')).toBe('false');
	});

	it('adds a block with a press, which takes the focus', async () => {
		const { draft, card } = await open({ given: without });
		await openPanel();
		await button(m.layout_add({ name: 'Bills' })).click();
		expect(draft().hidden).toEqual([]);
		await expect.poll(() => document.activeElement).toBe(card('bills'));
	});

	it('gives a block dragged from it to the page, at the place under the pointer', async () => {
		const { draft, tiles, card } = await open({ given: without });
		await openPanel();
		await carry(button(m.layout_add({ name: 'Bills' })).element(), middle(card('recent')));
		release();
		await expect.poll(tiles).toContain('bills 0+7');
		expect(draft().hidden).toEqual([]);
	});

	it('adds nothing with the click that ends a drag given up, by Escape or by coming back', async () => {
		const { draft } = await open({ given: without });
		await openPanel();
		const bills = button(m.layout_add({ name: 'Bills' })).element();
		const click = (detail: number) =>
			bills.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
		const at = middle(bills);
		await carry(bills, { x: at.x + 8, y: at.y });
		dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
		release();
		click(1);
		await carry(bills, { x: at.x - 400, y: at.y });
		dispatchEvent(pointer('pointermove', at.x, at.y));
		release();
		click(1);
		await new Promise(requestAnimationFrame);
		expect(draft()).toEqual(without);
		// A hand that trembles still presses.
		await carry(bills, { x: at.x + 8, y: at.y });
		release();
		click(1);
		await expect.poll(() => draft().hidden).toEqual([]);
	});

	it('takes back a block dropped on it', async () => {
		const { container, draft, card } = await open({});
		await openPanel();
		await carry(card('goals'), middle(container.querySelector('aside')!));
		await expect.element(page.getByText(m.layout_remove_drop())).toBeInTheDocument();
		release();
		await expect.poll(() => draft().hidden).toEqual(['goals']);
		expect(said(container)).toBe(m.layout_hidden_status({ name: 'Goals' }));
	});
});

describe('in one column', () => {
	const down = (name: string) => button(m.layout_down({ name }));
	const hide = (name: string) => button(m.layout_hide_aria({ name }));

	it('moves a block with the buttons, says where it is, and leaves the grid alone', async () => {
		const { container, draft } = await open({ stacked: true });
		(down('Types').element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		expect(draft()).toEqual({ ...START, order: ['recent', 'goals', 'types', 'bills'] });
		expect(said(container)).toBe(
			m.layout_status({ name: 'Types', state: m.layout_place({ position: 3, count: 4 }) })
		);
		await expect.element(down('Types')).toHaveFocus();
		await userEvent.keyboard('{Enter}');
		await expect.element(down('Types')).toHaveAttribute('aria-disabled', 'true');
	});

	it('follows the grid again once every block is back in its order', async () => {
		const { draft } = await open({ stacked: true });
		await down('Types').click();
		await button(m.layout_up({ name: 'Types' })).click();
		expect(draft()).toEqual(START);
	});

	it('drags a block by its grip, and Escape puts it back', async () => {
		const { container, draft } = await open({ stacked: true });
		const row = (name: Name) => container.querySelector(`[data-block="${name}"]`)!;
		const top = row('recent').getBoundingClientRect();
		await carry(row('bills').firstElementChild!, { x: top.x + 20, y: top.y });
		expect(draft().order![0]).toBe('bills');
		dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
		await expect.poll(draft).toEqual(START);
	});

	it('lists what is hidden, shows it again, and never loses the focus', async () => {
		const { draft } = await open({ stacked: true });
		await hide('Goals').click();
		expect(draft().hidden).toEqual(['goals']);
		await expect.element(hide('Bills')).toHaveFocus();
		// The focus moved by itself: no bubble opens over the row it went to.
		expect(
			page
				.getByRole('tooltip')
				.elements()
				.filter((tip) => tip.checkVisibility())
		).toEqual([]);
		await button(`${m.layout_show()} Goals`).click();
		expect(draft()).toEqual(START);
		await expect.element(hide('Goals')).toHaveFocus();
	});

	it('puts the focus on what can be shown once nothing is left to hide', async () => {
		await open({ stacked: true, given: { ...START, hidden: ['types', 'goals', 'bills'] } });
		await hide('Recent').click();
		await expect.element(button(`${m.layout_show()} Types`)).toHaveFocus();
	});
});

describe('the end of it', () => {
	const answer = (body: object) => {
		const fetched = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify(body)));
		vi.stubGlobal('fetch', fetched);
		return fetched;
	};
	const remove = () => button(m.layout_remove_aria({ name: 'Goals' })).element() as HTMLElement;

	it('goes back to the default layout, still unsaved, and says when it is already there', async () => {
		const { draft, onsaved } = await open({ given: { ...START, hidden: ['bills'] } });
		const reset = button(m.layout_default());
		await reset.click();
		expect([draft(), onsaved.mock.calls.length]).toEqual([START, 0]);
		await expect.element(reset).toHaveAttribute('aria-disabled', 'true');
	});

	it('sends the layout on screen, once, and hands it to the page', async () => {
		const fetched = answer({ type: 'success', status: 200, data: '[{}]' });
		const { onsaved } = await open({});
		remove().click();
		expect(fetched).not.toHaveBeenCalled();
		await button(m.common_save()).click();
		await expect.poll(() => onsaved.mock.calls.length).toBe(1);
		expect(onsaved.mock.calls[0][0].hidden).toEqual(['goals']);
		expect(fetched).toHaveBeenCalledTimes(1);
	});

	it('keeps the changes and says so when the save fails', async () => {
		answer({ type: 'failure', status: 400, data: '[{}]' });
		const { onsaved, draft } = await open({});
		remove().click();
		await button(m.common_save()).click();
		await expect.element(page.getByText(m.layout_save_failed())).toBeInTheDocument();
		expect([onsaved.mock.calls.length, draft().hidden]).toEqual([0, ['goals']]);
	});

	it('changes nothing while a save is on its way', async () => {
		let reply = (_: Response) => {};
		vi.stubGlobal(
			'fetch',
			vi.fn(() => new Promise<Response>((resolve) => (reply = resolve)))
		);
		const { onsaved, card, draft } = await open({});
		remove().click();
		await carry(card('bills'), middle(card('recent')));
		(button(m.common_save()).element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		await expect.element(button(m.common_cancel())).toBeDisabled();
		await expect.element(page.getByRole('button', { name: m.layout_add_block() })).toBeDisabled();
		expect(card('recent').closest('[inert]')).not.toBeNull();
		release();
		await new Promise(requestAnimationFrame);
		expect(draft().grid).toBeNull();
		reply(new Response(JSON.stringify({ type: 'success', status: 200, data: '[{}]' })));
		await expect.poll(() => onsaved.mock.calls.length).toBe(1);
	});

	it('sends nothing on « Cancel »', async () => {
		const fetched = answer({});
		const { oncancel, onsaved } = await open({});
		remove().click();
		await button(m.common_cancel()).click();
		expect([
			oncancel.mock.calls.length,
			onsaved.mock.calls.length,
			fetched.mock.calls.length
		]).toEqual([1, 0, 0]);
	});
});
