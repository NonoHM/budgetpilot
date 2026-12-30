import { describe, expect, it } from 'vitest';
import { arrangeable, settle, type PlacedTile, type Tile } from './blockLayout';

const {
	names,
	defaultTiles,
	growTile,
	hideBlock,
	moveTile,
	parse: parseLayout,
	placeBlock,
	resizeTile,
	showBlock,
	stackedBlocks,
	stepBlock,
	stepTile,
	stored
} = arrangeable({
	transactions: { main: true, min: 2, h: 6 },
	analysis: { main: true, min: 1, h: 1 },
	budgets: { main: false, min: 2, h: 4 },
	goals: { main: false, min: 2, h: 3 },
	bills: { main: false, min: 3, h: 5 },
	forecast: { main: false, min: 3, h: 4 }
});

type Name = (typeof names)[number];
const DEFAULT = stored(null);
const tile = (name: Name, x: number, w: number, h: number): Tile<Name> => ({ name, x, w, h });
/** « budgets 7+5 @0 h4 »: columns, row and height, readable in a failure. */
const say = (tiles: PlacedTile<Name>[] | null) =>
	tiles?.map(({ name, x, w, y, h }) => `${name} ${x}+${w} @${y} h${h}`) ?? null;
/** Two columns: transactions over analysis, budgets over goals. */
const page = [
	tile('transactions', 0, 7, 6),
	tile('budgets', 7, 5, 4),
	tile('goals', 7, 5, 3),
	tile('analysis', 0, 7, 1)
];

describe('settle', () => {
	it('puts each tile right under what is above it, whatever its columns', () => {
		expect(say(settle([...page, tile('bills', 3, 6, 3)]))).toEqual([
			'transactions 0+7 @0 h6',
			'budgets 7+5 @0 h4',
			'goals 7+5 @4 h3',
			'analysis 0+7 @6 h1',
			'bills 3+6 @7 h3'
		]);
	});
});

describe('moveTile', () => {
	it('changes nothing while the block is only lifted', () => {
		for (const { name, x, y } of settle(page))
			expect(moveTile(page, name, x + 1, y)).toEqual(settle(page));
		// Without the block held, the last one here would rise past it.
		const low = [
			tile('transactions', 0, 4, 6),
			tile('budgets', 0, 8, 7),
			tile('analysis', 4, 4, 2)
		];
		expect(moveTile(low, 'budgets', 0, 6.2)).toEqual(settle(low));
	});

	it('passes a tile once its top is under that tile’s middle, and takes its place', () => {
		expect(say(moveTile(page, 'budgets', 8, 1.4))![1]).toBe('budgets 7+5 @0 h4');
		expect(say(moveTile(page, 'budgets', 8, 1.6))!.slice(1, 3)).toEqual([
			'goals 7+5 @0 h3',
			'budgets 7+5 @3 h4'
		]);
	});

	it('takes the columns of the tile it is carried over', () => {
		expect(say(moveTile(page, 'budgets', 2, 0))).toEqual([
			'budgets 0+7 @0 h4',
			'goals 7+5 @0 h3',
			'transactions 0+7 @4 h6',
			'analysis 0+7 @10 h1'
		]);
	});

	it('fills the free room beside a tile', () => {
		const row = [tile('transactions', 0, 7, 6), tile('budgets', 0, 7, 4)];
		expect(say(moveTile(row, 'budgets', 9, 1))![1]).toBe('budgets 7+5 @0 h4');
	});

	it('brings in a block that was not there', () => {
		expect(say(moveTile(page, 'bills', 8, 0))![1]).toBe('bills 7+5 @0 h5');
	});
});

describe('stepTile', () => {
	it('reaches the next place that differs, and says when there is none', () => {
		expect(say(stepTile(page, 'goals', 'up'))!.slice(1, 3)).toEqual([
			'goals 7+5 @0 h3',
			'budgets 7+5 @3 h4'
		]);
		expect(say(stepTile(page, 'budgets', 'left'))![0]).toBe('budgets 0+7 @0 h4');
		expect([
			stepTile(page, 'budgets', 'up'),
			stepTile(page, 'goals', 'down'),
			stepTile(page, 'transactions', 'left'),
			stepTile(page, 'goals', 'right')
		]).toEqual([null, null, null, null]);
	});

	it('undoes a move down with a move up', () => {
		const down = stepTile(page, 'transactions', 'down')!;
		expect(stepTile(down, 'transactions', 'up')).toEqual(settle(page));
	});
});

describe('resizeTile', () => {
	it('moves the edge two tiles share, for both', () => {
		expect(say(resizeTile(page, 'transactions', { right: true }, 1, 0))).toEqual([
			'transactions 0+8 @0 h6',
			'budgets 8+4 @0 h4',
			'goals 8+4 @4 h3',
			'analysis 0+7 @6 h1'
		]);
		expect(resizeTile(page, 'transactions', { right: true }, 1, 0)).toHaveLength(4);
		expect(say(resizeTile(page, 'budgets', { left: true }, -2, 0))!.slice(0, 2)).toEqual([
			'transactions 0+5 @0 h6',
			'budgets 5+7 @0 h4'
		]);
	});

	it('sends under it a neighbour too narrow to give way', () => {
		expect(say(resizeTile(page, 'transactions', { right: true }, 5, 0))).toEqual([
			'transactions 0+12 @0 h6',
			'analysis 0+7 @6 h1',
			'budgets 7+5 @6 h4',
			'goals 7+5 @10 h3'
		]);
	});

	it('takes from the tile above what the top edge gains', () => {
		const next = say(resizeTile(page, 'goals', { top: true }, 0, -1));
		expect([next![1], next![2]]).toEqual(['budgets 7+5 @0 h3', 'goals 7+5 @3 h4']);
	});

	it('stops at the smallest and the largest size', () => {
		const small = resizeTile(page, 'budgets', { left: true, bottom: true }, 99, -99);
		const large = resizeTile(page, 'budgets', { bottom: true }, 0, 99);
		expect([say(small)![1], say(large)![1]]).toEqual(['budgets 8+4 @0 h2', 'budgets 7+5 @0 h24']);
	});
});

describe('growTile', () => {
	it('widens to the left once the right edge is at the border', () => {
		expect(say(growTile(page, 'budgets', 1, 0))!.slice(0, 2)).toEqual([
			'transactions 0+6 @0 h6',
			'budgets 6+6 @0 h4'
		]);
		expect(growTile([tile('budgets', 0, 12, 4)], 'budgets', 1, 0)).toBeNull();
	});
});

describe('any chain of moves and sizes', () => {
	it('never overlaps, leaves the grid or loses a block', () => {
		let seed = 7;
		const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
		let tiles = defaultTiles();
		for (let i = 0; i < 3000; i++) {
			const { name } = tiles[random(tiles.length)];
			const [a, b] = [random(12), random(20)];
			tiles =
				random(2) === 0
					? moveTile(tiles, name, a, b)
					: resizeTile(
							tiles,
							name,
							[{ left: true, top: true }, { right: true, bottom: true }, { right: true }][
								random(3)
							],
							a - 6,
							b - 10
						);
			expect(tiles.map((t) => t.name).sort()).toEqual([...names].sort());
			for (const [at, one] of tiles.entries()) {
				expect(one.x >= 0 && one.w >= 4 && one.x + one.w <= 12 && one.y >= 0).toBe(true);
				for (const two of tiles.slice(at + 1))
					expect(
						one.x < two.x + two.w &&
							two.x < one.x + one.w &&
							one.y < two.y + two.h &&
							two.y < one.y + one.h
					).toBe(false);
			}
		}
	});
});

describe('one column', () => {
	it('follows the grid until it has an order of its own, which leaves the grid alone', () => {
		const layout = {
			...DEFAULT,
			grid: [tile('goals', 0, 12, 3), ...page.filter((t) => t.name !== 'goals')]
		};
		expect(stackedBlocks(layout)[0]).toBe('goals');
		const moved = stepBlock(layout, 'goals', 1)!;
		expect([stackedBlocks(moved).slice(0, 2), moved.grid]).toEqual([
			['transactions', 'goals'],
			layout.grid
		]);
		expect([stepBlock(DEFAULT, 'transactions', -1), stepBlock(DEFAULT, 'forecast', 1)]).toEqual([
			null,
			null
		]);
		expect(stackedBlocks(placeBlock(DEFAULT, 'forecast', 0))[0]).toBe('forecast');
	});

	it('has no order of its own once it is the grid’s again, by any way back', () => {
		const moved = stepBlock(DEFAULT, 'forecast', -1)!;
		expect(moved.order).not.toBeNull();
		expect(stepBlock(moved, 'forecast', 1)).toEqual(DEFAULT);
		expect(hideBlock(moved, 'forecast').order).toBeNull();
		expect(showBlock({ ...moved, hidden: ['forecast'] }, 'forecast').order).not.toBeNull();
		expect(parseLayout(JSON.stringify({ ...DEFAULT, order: names }))).toEqual(DEFAULT);
	});

	it('hides a block on both, and shows it again', () => {
		const layout = hideBlock({ ...DEFAULT, grid: page }, 'goals');
		expect(layout.grid!.map((t) => t.name)).not.toContain('goals');
		expect(stackedBlocks(layout)).not.toContain('goals');
		const back = showBlock(layout, 'goals');
		expect([back.hidden, back.grid!.some((t) => t.name === 'goals')]).toEqual([[], true]);
	});
});

describe('a layout read back', () => {
	const parse = (value: object) => parseLayout(JSON.stringify({ ...DEFAULT, ...value }));

	it('drops what it does not know, counts a repeat once, and brings sizes within limits', () => {
		const { grid, order, hidden } = parse({
			grid: [
				tile('budgets', 11, 99, 0),
				tile('budgets', 0, 4, 4),
				tile('weather' as Name, 0, 4, 4),
				tile('goals', -3, 1, 50)
			],
			order: ['bills', 'weather', 'bills'],
			hidden: ['analysis', 'weather', 'goals']
		})!;
		expect(grid![0]).toEqual(tile('budgets', 0, 12, 2));
		// Hidden wins over a tile, and what is in neither list is shown.
		expect(grid!.map((t) => t.name).sort()).toEqual([
			'bills',
			'budgets',
			'forecast',
			'transactions'
		]);
		expect([order, hidden]).toEqual([['bills'], ['analysis', 'goals']]);
	});

	it.each([
		['no JSON', '{"grid":'],
		['another shape', '{"grid":{},"order":null,"hidden":[]}'],
		['no list of hidden blocks', '{"grid":null,"order":null}'],
		['null', 'null'],
		['a flood', JSON.stringify({ ...DEFAULT, hidden: Array(900).fill('goals') })]
	])('refuses %s, and a stored one gives the default', (_name, text) => {
		expect([parseLayout(text), stored(text)]).toEqual([null, DEFAULT]);
	});

	it('has room for a page of forty blocks, each with its place', () => {
		const blocks = Array.from({ length: 40 }, (_, i) => `a-block-with-a-long-name-${i}`);
		const many = arrangeable(
			Object.fromEntries(blocks.map((name) => [name, { main: true, min: 2, h: 20 }]))
		);
		const layout = {
			grid: blocks.map((name) => ({ name, x: 0, w: 12, h: 20 })),
			order: blocks.toReversed(),
			hidden: []
		};
		expect(many.parse(JSON.stringify(layout))).toEqual(layout);
	});

	it('drops a tile whose numbers are none, so the block goes to its default size', () => {
		const { grid } = parse({ grid: [{ name: 'goals', x: '0', w: 'wide', h: 2 }] })!;
		expect(grid!.find((t) => t.name === 'goals')).toEqual(tile('goals', 7, 5, 3));
	});
});
