import { json } from '@sveltejs/kit';
import { SUMMARY_ROWS } from '$lib/domain/paging';
import { requireUser } from '$lib/server/auth';
import { loadTransferProposalView } from '$lib/server/transactions/transferPairs';
import type { RequestHandler } from './$types';

/** The proposals a very long history asks for once its page is on screen (#1917). */
export const GET: RequestHandler = async ({ locals }) => {
	const user = requireUser(locals.user);
	return json(await loadTransferProposalView(user.id, { perPage: SUMMARY_ROWS }));
};
