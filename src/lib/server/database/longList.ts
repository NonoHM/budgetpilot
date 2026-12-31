import { normalizeForMatch } from '$lib/domain/normalize';
import { COUNTED_ROWS, pageOf, ROWS_PER_PAGE, type Paging } from '$lib/domain/paging';

/**
 * What the lists that may hold a million rows ask of the database (#1878), beside `pageOf`.
 */

/** Longer than any address or name worth typing. */
const MAX_SEARCH = 100;

/** The words searched for, from the address. PostgreSQL refuses a NUL in a text. */
export function searchedText(asked: string | null): string {
	return (asked ?? '').replaceAll('\0', '').trim().slice(0, MAX_SEARCH).toLowerCase();
}

/**
 * Rows in the order they were created. Sorting by date reads every row that matches, since no index
 * holds that order; while they can be counted (`Paging.more` is false) that is cheap. Past that the
 * ids stand in: a cuid starts with its time, and the table is kept in that order, so the first page
 * is read without the rest. Only ids given by hand fall elsewhere, which one row has (the account a
 * SQLite database starts with).
 */
export function creationOrder(
	more: boolean,
	way: 'asc' | 'desc'
): ({ createdAt: 'asc' | 'desc' } | { id: 'asc' | 'desc' })[] {
	return more ? [{ id: way }] : [{ createdAt: way }, { id: way }];
}

/** What a row is found by, whatever its capitals and accents. `wanted` is folded already. */
const holds = (texts: readonly (string | null)[], wanted: string) =>
	texts.some((text) => text !== null && normalizeForMatch(text).includes(wanted));

/**
 * One page of a list of names a member gave (#1909). Without a search, the database reads the page.
 * With one, the names alone are read whole and compared here, so that capitals and accents count for
 * as little on every engine, then the rows of the page: for a list made by hand or short by nature
 * (open sessions), never for transactions. An `order` no engine gives alike (a name, read as a person
 * sorts it) reads the names whole too.
 */
export async function namedPage<Name extends { id: string }, Row extends { id: string }>(
	asked: { search: string; page: string | null; perPage?: number },
	list: {
		/** Told where to stop. */
		count: (most: number) => Promise<number>;
		/** In the order of the list. */
		names: () => Promise<Name[]>;
		textsOf: (name: Name) => readonly (string | null)[];
		/** In the order of the list too. `more`: there are rows past those counted (`creationOrder`). */
		read: (
			among: { id?: { in: string[] } },
			window: { skip: number; take: number },
			more: boolean
		) => Promise<Row[]>;
		order?: (a: Name, b: Name) => number;
	}
): Promise<{ rows: Row[]; paging: Paging }> {
	const wanted = normalizeForMatch(asked.search);
	const perPage = asked.perPage ?? ROWS_PER_PAGE;
	if (!wanted && !list.order) {
		const { skip, take, ...paging } = pageOf(
			await list.count(COUNTED_ROWS + 1),
			asked.page,
			perPage
		);
		return {
			rows: paging.total ? await list.read({}, { skip, take }, paging.more) : [],
			paging
		};
	}
	const names = await list.names();
	const found = wanted ? names.filter((name) => holds(list.textsOf(name), wanted)) : [...names];
	if (list.order) found.sort(list.order);
	const { skip, take, ...paging } = pageOf(found.length, asked.page, perPage, Infinity);
	const ids = found.slice(skip, skip + take).map(({ id }) => id);
	const read = ids.length ? await list.read({ id: { in: ids } }, { skip: 0, take }, false) : [];
	const place = new Map(ids.map((id, at) => [id, at]));
	return { rows: read.sort((a, b) => place.get(a.id)! - place.get(b.id)!), paging };
}

/** What such a page is asked for, in its address. */
export const askedOf = (url: URL) => ({
	search: searchedText(url.searchParams.get('q')),
	page: url.searchParams.get('page')
});
