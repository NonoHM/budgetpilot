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
 * as little on every engine, then the rows of the page: for a list made by hand or
 * short by nature (open sessions), never for transactions.
 */
export async function namedPage<Name extends { id: string }, Row>(
	asked: { search: string; page: string | null },
	list: {
		/** Told where to stop. */
		count: (most: number) => Promise<number>;
		/** In the order of the list. */
		names: () => Promise<Name[]>;
		textsOf: (name: Name) => readonly (string | null)[];
		/** In the order of the list too. */
		read: (
			among: { id?: { in: string[] } },
			window: { skip: number; take: number }
		) => Promise<Row[]>;
	}
): Promise<{ rows: Row[]; paging: Paging }> {
	const wanted = normalizeForMatch(asked.search);
	if (!wanted) {
		const { skip, take, ...paging } = pageOf(await list.count(COUNTED_ROWS + 1), asked.page);
		return { rows: paging.total ? await list.read({}, { skip, take }) : [], paging };
	}
	const found = (await list.names()).filter((name) => holds(list.textsOf(name), wanted));
	const { skip, take, ...paging } = pageOf(found.length, asked.page, ROWS_PER_PAGE, Infinity);
	const ids = found.slice(skip, skip + take).map(({ id }) => id);
	return {
		rows: ids.length ? await list.read({ id: { in: ids } }, { skip: 0, take }) : [],
		paging
	};
}

/** What such a page is asked for, in its address. */
export const askedOf = (url: URL) => ({
	search: searchedText(url.searchParams.get('q')),
	page: url.searchParams.get('page')
});
