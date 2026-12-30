/** An action of the page on screen, its filter and page kept for who has no JavaScript. */
export const rateAction = (url: { search: string }, name: 'removeRate' | 'restoreRate') =>
	`${url.search ? `${url.search}&` : '?'}/${name}`;
