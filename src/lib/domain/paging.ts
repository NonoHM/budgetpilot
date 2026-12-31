/**
 * Pages of a list that may be very long. What it costs must not grow with the list, so a caller
 * counts up to `COUNTED_ROWS + 1` rows and no further (`count({ where, take: COUNTED_ROWS + 1 })`):
 * past that the screen says « 10,000+ » and the member narrows the list instead of turning pages.
 */
export const COUNTED_ROWS = 10_000;
export const ROWS_PER_PAGE = 50;
/** What a list shows inside a page about something else; « See all » leads to the rest. */
export const SUMMARY_ROWS = 3;
/** Fewer than this are read at a glance, so nothing is there to search them. */
export const WORTH_SEARCHING = 10;

/** « 1 234 », or « 10 000+ » past what was counted. */
export const shownCount = ({ total, more }: Pick<Paging, 'total' | 'more'>, locale: string) =>
	`${new Intl.NumberFormat(locale).format(total)}${more ? '+' : ''}`;

export interface Paging {
	page: number;
	totalPages: number;
	/** How many rows were counted, `COUNTED_ROWS` at most. */
	total: number;
	/** There are more rows than were counted. */
	more: boolean;
	hasPrevious: boolean;
	hasNext: boolean;
}

/** The page asked for in an address, brought back between the first and the last. */
export function pageOf(
	counted: number,
	asked: string | null,
	perPage = ROWS_PER_PAGE,
	/** `Infinity` for a list worked out whole, where every page can be read. */
	most = COUNTED_ROWS
): Paging & { skip: number; take: number } {
	const total = Math.min(counted, most);
	const totalPages = Math.max(1, Math.ceil(total / perPage));
	const wanted = /^\d{1,6}$/.test(asked ?? '') ? Number(asked) : 1;
	const page = Math.min(Math.max(1, wanted), totalPages);
	return {
		page,
		totalPages,
		total,
		more: counted > most,
		hasPrevious: page > 1,
		hasNext: page < totalPages,
		skip: (page - 1) * perPage,
		take: perPage
	};
}
