import { page } from '$app/state';
import { DEFAULT_DENOMINATION, type Denomination } from '$lib/domain/money';

/**
 * The member's base currency, for formatting a total (#1451). Read from the root layout's data,
 * which is per request, so a server render never sees another member's base. A row's own amount
 * is formatted with the row's pair, never with this.
 *
 * Call it while rendering (template or `$derived`): it reads `page`, which is reactive there.
 */
export function baseDenomination(): Denomination {
	const loaded = page.data?.baseDenomination as Denomination | undefined;
	return loaded ?? DEFAULT_DENOMINATION;
}
