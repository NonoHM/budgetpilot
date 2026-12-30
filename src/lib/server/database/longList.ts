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
