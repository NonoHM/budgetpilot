/** The order of a table: one column, one way. Written `amount:asc` in the address. */
export interface TableSort<Key extends string = string> {
	readonly key: Key;
	readonly dir: 'asc' | 'desc';
}

export interface TableSortRules<Key extends string> {
	/** The columns that can be sorted, each with the direction its first press gives. */
	readonly first: Readonly<Record<Key, TableSort['dir']>>;
	/** The order of a table nobody sorted. It is never written in the address. */
	readonly rest: TableSort<Key>;
}

/** What an address says is a claim: anything but a known column and direction is the resting order. */
export function parseTableSort<Key extends string>(
	raw: string | null,
	{ first, rest }: TableSortRules<Key>
): TableSort<Key> {
	for (const key of Object.keys(first) as Key[]) {
		for (const dir of ['asc', 'desc'] as const) {
			if (raw === `${key}:${dir}`) return { key, dir };
		}
	}
	return rest;
}

export function sortParam<Key extends string>(
	sort: TableSort<Key>,
	{ rest }: TableSortRules<Key>
): string {
	return sort.key === rest.key && sort.dir === rest.dir ? '' : `${sort.key}:${sort.dir}`;
}

/** The order a press on a column's title asks for. */
export function pressedSort<Key extends string>(
	current: TableSort<Key>,
	key: Key,
	{ first }: TableSortRules<Key>
): TableSort<Key> {
	if (current.key !== key) return { key, dir: first[key] };
	return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
}
