import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	// Read so SvelteKit re-runs this load on every navigation (#1451): the page loads read the base
	// fresh, and a base changed in another tab must not leave this one formatting in the old one.
	void url.pathname;
	return {
		user: locals.user
			? {
					email: locals.user.email,
					role: locals.user.role
				}
			: null,
		// #1451: every screen formats its totals in the member's base (`$lib/money/baseDenomination`).
		baseDenomination: locals.user ? await totalsCurrency(locals.user.id) : DEFAULT_DENOMINATION
	};
};
