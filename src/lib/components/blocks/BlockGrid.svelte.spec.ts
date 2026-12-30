import { page } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import { arrangeable, type BlockLayout } from '$lib/domain/blockLayout';
import BlockGrid, { measureBlocks } from './BlockGrid.svelte';

const model = arrangeable({
	recent: { main: true, min: 2, h: 6 },
	types: { main: true, min: 1, h: 2 },
	goals: { main: false, min: 2, h: 4 }
});
type Name = (typeof model.names)[number];
const START = model.stored(null);
const ORDERED: BlockLayout<Name> = { ...START, order: ['goals', 'types', 'recent'] };

async function draw(layout: BlockLayout<Name>, width: number) {
	await cleanup();
	await page.viewport(width, 900);
	// At 1100, what the navigation leaves of the window: a computer's, without room for two columns.
	document.body.style.width = width === 1100 ? '860px' : '';
	const { container } = await render(BlockGrid<Name>, {
		page: model,
		layout,
		block: createRawSnippet<[Name, number?]>((name) => ({
			render: () => `<div style="height: 50px">${name()}</div>`
		}))
	});
	return [...container.querySelectorAll<HTMLElement>('[data-block]')]
		.map((card) => ({ name: card.dataset.block, at: card.getBoundingClientRect() }))
		.map(({ name, at }) => ({ name, x: at.x, y: at.y, w: at.width, h: at.height }));
}
const down = (cards: { name?: string; y: number }[]) =>
	cards.toSorted((a, b) => a.y - b.y).map((card) => card.name);

afterEach(async () => {
	document.body.style.width = '';
	await page.viewport(414, 896);
});

describe('the order of a phone', () => {
	it('leaves the computer page as it was', async () => {
		expect(await draw(ORDERED, 1280)).toEqual(await draw(START, 1280));
		expect(measureBlocks().stacked).toBe(false);
	});

	it.each([390, 900, 1100])('is the one column of a window %i px wide', async (width) => {
		const cards = await draw(ORDERED, width);
		expect(down(cards)).toEqual(ORDERED.order);
		expect(new Set(cards.map((card) => `${card.x} ${card.w}`)).size).toBe(1);
		expect(measureBlocks().stacked).toBe(true);
	});

	it('follows the grid until it is chosen', async () => {
		const grid = [
			{ name: 'goals' as const, x: 0, w: 12, h: 4 },
			{ name: 'recent' as const, x: 0, w: 6, h: 6 },
			{ name: 'types' as const, x: 6, w: 6, h: 6 }
		];
		expect(down(await draw({ ...START, grid }, 900))).toEqual(['goals', 'recent', 'types']);
	});
});
