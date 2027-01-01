import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { AMOUNTS_COOKIE, areAmountsHidden } from '$lib/domain/amountsHidden';
import {
	foldedNavGroups,
	isNavCollapsed,
	NAV_COLUMN_COOKIE,
	NAV_GROUPS_COOKIE
} from '$lib/domain/navColumn';
import { isTodoListFolded, TODO_LIST_COOKIE } from '$lib/domain/todoListFold';
import { countUnreadAlerts } from '$lib/server/alerts/inbox';
import { ASSISTANT_ACCESS } from '$lib/assistant/accessKey';
import { readAssistantAccess } from '$lib/server/assistant/access';
import { requiredStep } from '$lib/server/auth/requiredStep';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ cookies, depends, locals, url }) => {
	depends(ASSISTANT_ACCESS);
	// Read so SvelteKit re-runs this load on every navigation (#1451): the page loads read the base
	// fresh, and a base changed in another tab must not leave this one formatting in the old one.
	void url.pathname;
	const navFolded = foldedNavGroups(cookies.get(NAV_GROUPS_COOKIE));
	// Held on a password to replace or two-factor to set up, a member is sent none of their data: the
	// password alone brought them there.
	const member = locals.user && !requiredStep(locals.user) ? locals.user : null;
	const assistant = member ? await readAssistantAccess(member.id) : null;
	return {
		user: locals.user
			? {
					email: locals.user.email,
					role: locals.user.role,
					...(member?.name && { name: member.name })
				}
			: null,
		// #1451: every screen formats its totals in the member's base (`$lib/money/baseDenomination`).
		baseDenomination: member ? await totalsCurrency(member.id) : DEFAULT_DENOMINATION,
		// Present only when set: a required field here is one more line in every page's spec.
		...(isNavCollapsed(cookies.get(NAV_COLUMN_COOKIE)) && { navCollapsed: true }),
		...(navFolded.length > 0 && { navFolded }),
		...(areAmountsHidden(cookies.get(AMOUNTS_COOKIE)) && { amountsHidden: true }),
		...(isTodoListFolded(cookies.get(TODO_LIST_COOKIE)) && { todoFolded: true }),
		...(assistant && { assistant }),
		// Not awaited, so it is streamed after the page: a budget carried over for years takes half a
		// second to add up, and no page may wait for the bell. It never rejects.
		...(member && { alertCount: countUnreadAlerts(member.id) })
	};
};
