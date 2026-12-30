import { navigating, page } from '$app/state';
import { addressOf } from './connection.svelte';

/**
 * Another view of `pathname` is being opened: when to draw its placeholder rows. Not for the address
 * already shown, whose rows can stay, and which a page change put off goes back to (#1881).
 */
export function isOpening(pathname: string): boolean {
	const to = navigating.to?.url;
	return to?.pathname === pathname && addressOf(to) !== addressOf(page.url);
}
