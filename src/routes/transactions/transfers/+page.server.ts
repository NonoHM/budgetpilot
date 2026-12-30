import { pageOf, ROWS_PER_PAGE } from '$lib/domain/paging';
import { requireUser } from '$lib/server/auth';
import { transferPairActions } from '$lib/server/transactions/transferPairActions';
import { loadTransferProposalView } from '$lib/server/transactions/transferPairs';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const page = url.searchParams.get('page');
	const proposals = await loadTransferProposalView(requireUser(locals.user).id, { page });
	return { ...proposals, paging: pageOf(proposals.total, page, ROWS_PER_PAGE, Infinity) };
};

export const actions: Actions = transferPairActions;
