import { browserCookie } from './browserCookie';

/**
 * How many rows a page of a long table holds. A cookie per browser, like the theme: a phone and a
 * desktop differ, and the server reads it before the first paint.
 */
export const ROWS_PER_PAGE_COOKIE = 'bp-rows';

export const PAGE_SIZES = [25, 50, 100] as const;
export type RowsPerPage = (typeof PAGE_SIZES)[number];

/** A value the browser sends is a claim: anything outside the list is the smallest size. */
export function parseRowsPerPage(raw: string | undefined): RowsPerPage {
	return PAGE_SIZES.find((size) => String(size) === raw) ?? PAGE_SIZES[0];
}

export function rowsPerPageCookie(size: RowsPerPage, secure: boolean): string {
	return browserCookie(ROWS_PER_PAGE_COOKIE, String(size), secure);
}

/** The page that holds the first row now in view, once pages have another size. */
export function pageAfterResize(page: number, from: number, to: number): number {
	return Math.floor(((page - 1) * from) / to) + 1;
}
