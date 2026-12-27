import { redirect } from '@sveltejs/kit';
import { ADD_TRANSACTION_LINK } from '$lib/domain/addTransactionLink';
import type { PageServerLoad } from './$types';

/** The installed app's shortcut (#1191). A path of its own, so it survives a sign-in. */
export const load: PageServerLoad = () => {
	throw redirect(303, ADD_TRANSACTION_LINK);
};
