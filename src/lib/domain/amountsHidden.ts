import { browserCookie } from './browserCookie';

/**
 * Whether this browser hides every amount (#1826). A cookie per browser, like the theme, so the first
 * paint is already masked and a phone can hide what a desktop shows. It hides from someone looking at
 * the screen and guards nothing: exports, the API and alerts sent out never read it.
 */
export const AMOUNTS_COOKIE = 'bp-amounts';

/** A value the browser sends is a claim: anything but `hidden` shows the amounts. */
export function areAmountsHidden(raw: string | undefined): boolean {
	return raw === 'hidden';
}

export function amountsCookie(hidden: boolean, secure: boolean): string {
	return browserCookie(AMOUNTS_COOKIE, hidden ? 'hidden' : 'shown', secure);
}
