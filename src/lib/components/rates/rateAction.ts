/**
 * An action of the page on screen, its filter and page kept for who has no JavaScript. An action
 * already in the address goes: SvelteKit runs the first one it reads there.
 */
export const rateAction = (url: { search: string }, name: 'removeRate' | 'restoreRate') => {
	const kept = [...new URLSearchParams(url.search)].filter(([key]) => !key.startsWith('/'));
	return `?${new URLSearchParams(kept)}${kept.length ? '&' : ''}/${name}`;
};
