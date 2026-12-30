import { error, fail } from '@sveltejs/kit';
import { isDeletableKind, type DeletionFilter } from '$lib/domain/apiDeletions';
import * as m from '$lib/paraglide/messages';
import {
	keepDeletions,
	listWaitingDeletions,
	waitingByToken,
	waitingKinds
} from '$lib/server/api/deletions';
import { requireUser } from '$lib/server/auth';
import { isApiOn } from '$lib/server/auth/accessTokenPolicy';
import { logReferenceRefused } from '$lib/server/logging/authz';
import type { Actions, PageServerLoad } from './$types';

const MAX_SEARCH = 100;

/** The filter in the page's own address, which its actions carry too. */
function filterOf(params: URLSearchParams): DeletionFilter {
	const kind = params.get('kind') ?? '';
	return {
		tokenId: params.get('token') || undefined,
		kind: isDeletableKind(kind) ? kind : undefined,
		search: params.get('q')?.slice(0, MAX_SEARCH)
	};
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	if (!isApiOn()) error(404); // authz-exempt: the whole API, whoever asks
	// First, because it drops what is gone already.
	const { deletions, paging } = await listWaitingDeletions(
		user.id,
		filterOf(url.searchParams),
		url.searchParams.get('page')
	);
	const [tokens, kinds] = await Promise.all([waitingByToken(user.id), waitingKinds(user.id)]);
	return { deletions, paging, tokens, kinds };
};

export const actions: Actions = {
	// Asks for nothing: it only keeps what is there.
	keep: async ({ locals, request, url }) => {
		const user = requireUser(locals.user);
		const id = (await request.formData()).get('id');
		if (
			(await keepDeletions(user.id, id ? { id: String(id) } : filterOf(url.searchParams))) === 0
		) {
			logReferenceRefused(user.id, 'api_deletion');
			return fail(404, { keepError: m.api_error_keep() });
		}
		return { kept: true };
	}
};
