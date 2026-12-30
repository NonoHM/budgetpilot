import { browserCookie } from './browserCookie';

/**
 * What this browser last opened from the general search. A cookie per browser, like the column's
 * (`navColumn`), and never a name: it holds kinds and ids, which the member's own names give back.
 * Another member's ids on a shared computer therefore show nothing.
 */
export const RECENT_SEARCH_COOKIE = 'bp-recent';
export const RECENT_SEARCH_LIMIT = 3;

/** `page_reports`, `category_<id>`. */
const KEY = /^(page|category|account|tag)_[\w-]{1,64}$/;

/** A value the browser sends is a claim: anything that is not a key is dropped. */
export function recentSearches(raw: string | null | undefined): string[] {
	const keys = (raw ?? '').split('.').filter((key) => KEY.test(key));
	return [...new Set(keys)].slice(0, RECENT_SEARCH_LIMIT);
}

/** `key` first, then what was there. A transaction is never kept: its key is not one. */
export function withRecentSearch(raw: string | null | undefined, key: string): string[] {
	return recentSearches([key, ...recentSearches(raw)].join('.'));
}

export function recentSearchCookie(keys: readonly string[], secure: boolean): string {
	return browserCookie(RECENT_SEARCH_COOKIE, keys.join('.'), secure);
}
