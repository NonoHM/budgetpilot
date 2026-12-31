/**
 * What a list keeps in its address, without the name of a form action. A form posted by the browser
 * itself leads to `/admin?q=paul&/deleteUser`: that last one is no filter, and no link carries it on.
 * Nor does a link carry on what is asked once: the news of what was just done, a preview.
 */
const ONCE = ['cancelled', 'preview'];
export function listParams(url: { search: string }): URLSearchParams {
	return new URLSearchParams(
		[...new URLSearchParams(url.search)].filter(
			([name]) => !name.startsWith('/') && !ONCE.includes(name)
		)
	);
}

/** A form action of this page that comes back to the same search, filter and page. */
export const actionHere = (url: { search: string }, action: string): string =>
	`?${listParams(url)}&/${action}`;

/** This address with some of it changed. Anything but another page starts again at the first. */
export function listHref(
	url: { pathname: string; search: string },
	changes: Record<string, string>
): `/${string}` {
	const params = listParams(url);
	params.delete('page');
	for (const [name, value] of Object.entries(changes)) {
		if (value) params.set(name, value);
		else params.delete(name);
	}
	return `${url.pathname as `/${string}`}?${params}`;
}
