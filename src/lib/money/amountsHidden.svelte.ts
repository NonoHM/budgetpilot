import { page } from '$app/state';
import { AMOUNTS_COOKIE, amountsCookie, areAmountsHidden } from '$lib/domain/amountsHidden';
import { readBrowserCookie } from '$lib/domain/browserCookie';

// Once pressed, this tab's own choice wins over the layout's data: a link hovered before the press has
// already preloaded the old cookie's answer. Written by a press alone, so never on the server, where a
// module is shared by every member.
let chosen = $state<boolean>();

/** Call it while rendering (template or `$derived`), as `baseDenomination`. */
export function amountsHidden(): boolean {
	return chosen ?? page.data?.amountsHidden === true;
}

export function toggleAmounts(): void {
	chosen = !amountsHidden();
	document.cookie = amountsCookie(chosen, location.protocol === 'https:');
}

/** Takes the choice another tab made since: a shared screen shows whichever tab comes to the front. */
export function readAmountsChoice(): void {
	const kept = readBrowserCookie(document.cookie, AMOUNTS_COOKIE);
	if (kept) chosen = areAmountsHidden(kept);
}
