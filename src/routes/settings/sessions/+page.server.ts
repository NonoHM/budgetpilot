import type { Actions } from '@sveltejs/kit';
import { liveSessionsPage, readAccessConfirmedUntil, requireUser } from '$lib/server/auth';
import { countLiveAccessTokens } from '$lib/server/auth/accessTokens';
import { accessToDraw } from '$lib/server/auth/reauth';
import { sessionActions } from '$lib/server/auth/sessionActions';
import { readFactorState } from '$lib/server/auth/totpAcceptance';
import { askedOf } from '$lib/server/database/longList';
import type { PageServerLoad } from './$types';

/** Every session of the member that is still open (#1911, `ASVS v5.0.0-7.5.2`). */
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const [{ rows, paging }, factorState, confirmedUntil, accessTokens] = await Promise.all([
		liveSessionsPage(user, askedOf(url)),
		readFactorState(user.id),
		readAccessConfirmedUntil(user, new Date()),
		countLiveAccessTokens(user.id)
	]);
	return {
		sessions: rows,
		paging,
		accessTokens,
		access: accessToDraw(factorState, confirmedUntil)
	};
};

export const actions: Actions = sessionActions;
