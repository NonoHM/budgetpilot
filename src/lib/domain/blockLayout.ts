/**
 * The blocks of a page a member can arrange (#1882): which ones show, where and how large. One model
 * for every such page, made from the page's own list of blocks (`dashboardLayout.ts` is the first).
 *
 * On a computer the blocks sit on a grid of twelve columns. A tile holds its column, its width and
 * its height, never its row: a tile rises until it meets the one above it, so the list's order gives
 * every row (`settle`) and no stored layout can hold an overlap or a hole. A phone has one column,
 * where a place is a rank: `order`. Neither changes the other; a hidden block is hidden on both.
 */
export interface Tile<Name extends string> {
	name: Name;
	x: number;
	w: number;
	h: number;
}
export interface PlacedTile<Name extends string> extends Tile<Name> {
	y: number;
}

export interface BlockLayout<Name extends string> {
	/** Null: the default page, whose cards take the height of their content. */
	grid: Tile<Name>[] | null;
	/** Null: the order of the grid. */
	order: Name[] | null;
	hidden: Name[];
}

export interface BlockSize {
	/** In the wide column of the default page, instead of the narrow one. */
	main: boolean;
	/** The height under which it says nothing. */
	min: number;
	/** The height it gets when it is added. */
	h: number;
}

export const GRID_COLUMNS = 12;
/** One row and the gap under it, in px: a tile of `h` rows is `h * ROW_STEP - GAP` tall. */
export const ROW_PX = 12;
export const GAP_PX = 32;
export const ROW_STEP = ROW_PX + GAP_PX;
const MIN_WIDTH = 4;
const MAX_HEIGHT = 24;
const MAIN_WIDTH = 7;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const byPlace = <Name extends string>(a: PlacedTile<Name>, b: PlacedTile<Name>) =>
	a.y - b.y || a.x - b.x;
const inSameColumns = <Name extends string>(a: Tile<Name>, b: Tile<Name>) =>
	a.x < b.x + b.w && b.x < a.x + a.w;
const inSameRows = <Name extends string>(a: PlacedTile<Name>, b: PlacedTile<Name>) =>
	a.y < b.y + b.h && b.y < a.y + a.h;

/** Each tile, in turn, right under the ones already there. */
export function settle<Name extends string>(tiles: readonly Tile<Name>[]): PlacedTile<Name>[] {
	const placed: PlacedTile<Name>[] = [];
	for (const { name, x, w, h } of tiles) {
		const above = placed.filter((other) => inSameColumns(other, { name, x, w, h }));
		placed.push({ name, x, w, h, y: Math.max(0, ...above.map((other) => other.y + other.h)) });
	}
	return placed.sort(byPlace);
}

/**
 * `rest` with the block at a place: its columns, and the row its top is at. It goes before the first
 * tile of those columns whose middle is lower.
 */
function insert<Name extends string>(
	rest: PlacedTile<Name>[],
	tile: Tile<Name>,
	top: number
): PlacedTile<Name>[] {
	const at = rest.findIndex((other) => inSameColumns(other, tile) && other.y + other.h / 2 > top);
	const tiles: Tile<Name>[] = [...rest];
	tiles.splice(at < 0 ? rest.length : at, 0, tile);
	return settle(tiles);
}

/**
 * The columns a block takes under the pointer: those of the tile there, so the page stays aligned,
 * else the free room between its neighbours, else its own width around the pointer.
 */
function columnsAt<Name extends string>(
	rest: PlacedTile<Name>[],
	tile: Tile<Name>,
	column: number,
	top: number
): Tile<Name> {
	const row = Math.max(0, Math.floor(top));
	const beside = rest.filter((other) => other.y <= row && row < other.y + other.h);
	const under = beside.find((other) => other.x <= column && column < other.x + other.w);
	if (under) return { ...tile, x: under.x, w: under.w };
	const from = Math.max(0, ...beside.map((o) => o.x + o.w).filter((end) => end <= column));
	const to = Math.min(GRID_COLUMNS, ...beside.map((o) => o.x).filter((start) => start > column));
	if (beside.length > 0 && to - from >= MIN_WIDTH) return { ...tile, x: from, w: to - from };
	return { ...tile, x: clamp(column - (tile.w >> 1), 0, GRID_COLUMNS - tile.w) };
}

const same = <T>(a: readonly T[], b: readonly T[]) => JSON.stringify(a) === JSON.stringify(b);

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Edges {
	left?: boolean;
	right?: boolean;
	top?: boolean;
	bottom?: boolean;
}

export function isDefaultLayout(layout: BlockLayout<string>): boolean {
	return !layout.grid && !layout.order && layout.hidden.length === 0;
}

/**
 * How many lines of a list a card of `rows` holds, from the height of all the rest and of one line.
 * One at least: a card with a title alone says nothing.
 */
export const rowsThatFit = (rows: number | undefined, rest: number, line: number) =>
	rows === undefined
		? Number.POSITIVE_INFINITY
		: Math.max(1, Math.floor((rows * ROW_STEP - GAP_PX - rest) / line));

/** Everything a page does with its blocks, listed in the order of its default layout. */
export function arrangeable<Name extends string>(blocks: Record<Name, BlockSize>) {
	const NAMES = Object.keys(blocks) as Name[];
	/** Far above what the known blocks take (about 70 characters each), so nothing larger is parsed. */
	const MAX_CHARS = 800 + 200 * NAMES.length;
	const isBlock = (name: unknown): name is Name => (NAMES as unknown[]).includes(name);

	/** The default page as tiles, with the height each card has on screen when it is known. */
	function defaultTiles(
		hidden: readonly Name[] = [],
		rows: Partial<Record<Name, number>> = {}
	): PlacedTile<Name>[] {
		return settle(
			NAMES.filter((name) => !hidden.includes(name)).map((name) => ({
				name,
				x: blocks[name].main ? 0 : MAIN_WIDTH,
				w: blocks[name].main ? MAIN_WIDTH : GRID_COLUMNS - MAIN_WIDTH,
				h: clamp(rows[name] ?? blocks[name].h, blocks[name].min, MAX_HEIGHT)
			}))
		);
	}

	/** The two columns of the default page. */
	const defaultColumns = (hidden: readonly Name[]) =>
		[true, false].map((main) =>
			NAMES.filter((name) => blocks[name].main === main && !hidden.includes(name))
		);

	/** A block carried to a column, `top` being the row its upper edge is at. */
	function moveTile(
		tiles: readonly Tile<Name>[],
		name: Name,
		column: number,
		top: number
	): PlacedTile<Name>[] {
		const own = tiles.find((tile) => tile.name === name);
		const rest = settle(tiles.filter((tile) => tile.name !== name));
		// Lifted and not carried anywhere, it changes nothing, even where another could rise past it.
		if (own && own.x <= column && column < own.x + own.w) {
			const placed = settle(tiles);
			const { y } = placed.find((tile) => tile.name === name)!;
			if (Math.abs(top - y) < 0.5) return placed;
		}
		// Until the pointer leaves its columns, a block keeps them.
		if (own && own.x <= column && column < own.x + own.w) return insert(rest, own, top);
		const tile = own ?? { name, x: 0, w: GRID_COLUMNS - MAIN_WIDTH, h: blocks[name].h };
		return insert(rest, columnsAt(rest, tile, column, top), top);
	}

	/** One press of an arrow: the next place that differs. Null: there is none that way. */
	function stepTile(
		tiles: readonly Tile<Name>[],
		name: Name,
		direction: Direction
	): PlacedTile<Name>[] | null {
		const placed = settle(tiles);
		const own = placed.find((tile) => tile.name === name);
		if (!own) return null;
		if (direction === 'left' || direction === 'right') {
			const column = direction === 'left' ? own.x - 1 : own.x + own.w;
			if (column < 0 || column >= GRID_COLUMNS) return null;
			const next = moveTile(placed, name, column, own.y);
			return same(next, placed) ? null : next;
		}
		const last = Math.max(...placed.map((tile) => tile.y + tile.h));
		const by = direction === 'up' ? -0.5 : 0.5;
		for (let top = own.y + by; top >= -1 && top <= last; top += by) {
			const next = moveTile(placed, name, own.x, top);
			if (!same(next, placed)) return next;
		}
		return null;
	}

	/**
	 * An edge pulled by so many columns and rows. The edge two tiles share moves for both, so widening
	 * one narrows its neighbour; a neighbour already at its narrowest goes under instead.
	 */
	function resizeTile(
		tiles: readonly Tile<Name>[],
		name: Name,
		edges: Edges,
		columns: number,
		rows: number
	): PlacedTile<Name>[] {
		const placed = settle(tiles);
		const own = placed.find((tile) => tile.name === name);
		if (!own) return placed;
		const next = new Map(placed.map((tile) => [tile.name, { ...tile }]));
		const me = next.get(name)!;
		const pushed = new Set<Name>();

		if (edges.right || edges.left) {
			const [start, end] = [own.x, own.x + own.w];
			me.x = edges.left ? clamp(start + columns, 0, end - MIN_WIDTH) : start;
			const right = edges.left ? end : clamp(end + columns, start + MIN_WIDTH, GRID_COLUMNS);
			me.w = right - me.x;
			for (const other of placed) {
				if (other === own || !inSameRows(other, own)) continue;
				const neighbour = next.get(other.name)!;
				const far = other.x + other.w;
				if (edges.left && far <= start && (far === start || far > me.x)) {
					if (me.x - other.x >= MIN_WIDTH) neighbour.w = me.x - other.x;
					else pushed.add(other.name);
				} else if (!edges.left && other.x >= end && (other.x === end || other.x < right)) {
					if (far - right >= MIN_WIDTH) Object.assign(neighbour, { x: right, w: far - right });
					else pushed.add(other.name);
				}
			}
		}
		const { min } = blocks[name];
		if (edges.bottom) me.h = clamp(own.h + rows, min, MAX_HEIGHT);
		else if (edges.top) {
			const above = placed.filter(
				(other) => other.y + other.h === own.y && inSameColumns(other, own)
			);
			if (above.length > 0) {
				const up = Math.min(MAX_HEIGHT - own.h, ...above.map((o) => o.h - blocks[o.name].min));
				const down = Math.min(own.h - min, ...above.map((o) => MAX_HEIGHT - o.h));
				const by = clamp(rows, -Math.max(0, up), Math.max(0, down));
				me.h = own.h - by;
				for (const other of above) next.get(other.name)!.h = other.h + by;
			} else me.h = clamp(own.h - rows, min, MAX_HEIGHT);
		}
		const order = placed.map((tile) => next.get(tile.name)!);
		const first = order.filter((tile) => !pushed.has(tile.name));
		first.splice(first.indexOf(me) + 1, 0, ...order.filter((tile) => pushed.has(tile.name)));
		return settle(first);
	}

	/** One press on a size: the free edge moves, or the other one once the first is at the border. */
	function growTile(
		tiles: readonly Tile<Name>[],
		name: Name,
		columns: number,
		rows: number
	): PlacedTile<Name>[] | null {
		const placed = settle(tiles);
		const own = placed.find((tile) => tile.name === name);
		if (!own) return null;
		const atBorder = own.x + own.w === GRID_COLUMNS && own.x > 0;
		const next = resizeTile(
			placed,
			name,
			{ left: columns !== 0 && atBorder, right: columns !== 0 && !atBorder, bottom: rows !== 0 },
			atBorder ? -columns : columns,
			rows
		);
		return same(next, placed) ? null : next;
	}

	/** Every visible block, in the order one column shows them. */
	function stackedBlocks(layout: BlockLayout<Name>): Name[] {
		const known = layout.order ?? (layout.grid ? settle(layout.grid).map((tile) => tile.name) : []);
		return [...new Set([...known, ...NAMES])].filter((name) => !layout.hidden.includes(name));
	}

	/** An order that is the grid's own is none: the single column then follows the grid again. */
	function withoutNeedlessOrder(layout: BlockLayout<Name>): BlockLayout<Name> {
		const own = stackedBlocks({ ...layout, order: null });
		return same(stackedBlocks(layout), own) ? { ...layout, order: null } : layout;
	}

	function hideBlock(layout: BlockLayout<Name>, name: Name): BlockLayout<Name> {
		return withoutNeedlessOrder({
			grid: layout.grid?.filter((tile) => tile.name !== name) ?? null,
			order: layout.order?.filter((other) => other !== name) ?? null,
			hidden: [...layout.hidden.filter((other) => other !== name), name]
		});
	}

	/** On the grid it goes last; `moveTile` puts it elsewhere. */
	function showBlock(layout: BlockLayout<Name>, name: Name): BlockLayout<Name> {
		return withoutNeedlessOrder(
			complete({ ...layout, hidden: layout.hidden.filter((other) => other !== name) })
		);
	}

	/** One rank up or down in the single column. Null: it is already at that end. */
	function stepBlock(
		layout: BlockLayout<Name>,
		name: Name,
		step: -1 | 1
	): BlockLayout<Name> | null {
		const from = stackedBlocks(layout).indexOf(name);
		const to = from + step;
		if (from < 0 || to < 0 || to >= stackedBlocks(layout).length) return null;
		return placeBlock(layout, name, to);
	}

	/** `index` counts the other visible blocks. */
	function placeBlock(layout: BlockLayout<Name>, name: Name, index: number): BlockLayout<Name> {
		const others = stackedBlocks(layout).filter((other) => other !== name);
		return withoutNeedlessOrder({ ...layout, order: others.toSpliced(index, 0, name) });
	}

	/** A visible block the grid does not hold, such as one a later version added, goes under the rest. */
	function complete(layout: BlockLayout<Name>): BlockLayout<Name> {
		if (!layout.grid) return layout;
		const held = new Set(layout.grid.map((tile) => tile.name));
		const missing = defaultTiles(layout.hidden).filter((tile) => !held.has(tile.name));
		return {
			...layout,
			grid: [...layout.grid, ...missing].map(({ name, x, w, h }) => ({ name, x, w, h }))
		};
	}

	function readNames(given: unknown): Name[] | null {
		return Array.isArray(given) ? [...new Set(given.filter(isBlock))] : null;
	}

	function readTile(given: unknown): Tile<Name> | null {
		if (typeof given !== 'object' || given === null) return null;
		const { name, x, w, h } = given as Record<string, unknown>;
		if (!isBlock(name) || ![x, w, h].every(Number.isSafeInteger)) return null;
		const width = clamp(w as number, MIN_WIDTH, GRID_COLUMNS);
		return {
			name,
			x: clamp(x as number, 0, GRID_COLUMNS - width),
			w: width,
			h: clamp(h as number, blocks[name].min, MAX_HEIGHT)
		};
	}

	/**
	 * The one reader of a layout, posted, stored or restored: null when it is not one. A name this version
	 * does not know is dropped, a repeated one counts once, a size is brought within its limits, and a
	 * block it does not hold is shown, so a layout saved before a block existed does not hide it.
	 */
	function read(given: unknown): BlockLayout<Name> | null {
		if (typeof given !== 'object' || given === null) return null;
		const { grid, order, hidden } = given as Record<string, unknown>;
		const names = readNames(hidden);
		if (
			!names ||
			(grid !== null && !Array.isArray(grid)) ||
			(order !== null && !Array.isArray(order))
		)
			return null;
		const seen = new Set<Name>(names);
		const tiles = grid?.map(readTile).filter((tile): tile is Tile<Name> => {
			if (!tile || seen.has(tile.name)) return false;
			seen.add(tile.name);
			return true;
		});
		return withoutNeedlessOrder(
			complete({
				grid: tiles ?? null,
				order: readNames(order)?.filter((name) => !names.includes(name)) ?? null,
				hidden: names
			})
		);
	}

	function parse(text: string): BlockLayout<Name> | null {
		if (text.length > MAX_CHARS) return null;
		try {
			return read(JSON.parse(text));
		} catch {
			return null;
		}
	}

	/** What the database holds: nothing chosen, or a text nobody can read, is the default layout. */
	function stored(text: string | null): BlockLayout<Name> {
		return (text !== null && parse(text)) || { grid: null, order: null, hidden: [] };
	}

	return {
		names: NAMES,
		heightOf: (name: Name) => blocks[name].h,
		defaultTiles,
		defaultColumns,
		moveTile,
		stepTile,
		resizeTile,
		growTile,
		stackedBlocks,
		hideBlock,
		showBlock,
		stepBlock,
		placeBlock,
		read,
		parse,
		stored
	};
}

export type Arrangeable<Name extends string> = ReturnType<typeof arrangeable<Name>>;
