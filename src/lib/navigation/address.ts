const DATA_SUFFIX = '/__data.json';

/** The page a data request is for, or `null` for any other request. */
export function pageOf(input: RequestInfo | URL, init?: RequestInit): string | null {
	if (input instanceof Request || (init?.method ?? 'GET') !== 'GET') return null;
	const url = new URL(input, location.href);
	if (url.origin !== location.origin || !url.pathname.endsWith(DATA_SUFFIX)) return null;
	url.pathname = url.pathname.slice(0, -DATA_SUFFIX.length) || '/';
	return addressOf(url);
}

/** One spelling per address: SvelteKit rewrites the query of a data request, and adds its own to it. */
export function addressOf(url: {
	pathname: string;
	searchParams: Iterable<[string, string]>;
}): string {
	const query = [...url.searchParams].filter(([name]) => !name.startsWith('x-sveltekit-'));
	return `${url.pathname}?${new URLSearchParams(query)}`;
}

/** SvelteKit prepares its error page, for which it reads the layout alone. */
export const isForErrorPage = (input: string | URL) =>
	new URL(input, location.href).searchParams.get('x-sveltekit-invalidated') === '1';
