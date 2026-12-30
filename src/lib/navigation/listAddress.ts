/**
 * What a list keeps in its address, without the name of a form action. A form posted by the browser
 * itself leads to `/admin?q=paul&/deleteUser`: that last one is no filter, and no link carries it on.
 */
export function listParams(url: { search: string }): URLSearchParams {
	return new URLSearchParams(
		[...new URLSearchParams(url.search)].filter(([name]) => !name.startsWith('/'))
	);
}

/** A form action of this page that comes back to the same search, filter and page. */
export const actionHere = (url: { search: string }, action: string): string =>
	`?${listParams(url)}&/${action}`;
