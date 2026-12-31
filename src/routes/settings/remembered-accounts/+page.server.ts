import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { askedOf } from '$lib/server/database/longList';
import { forgetRememberedAccount, rememberedAccountsPage } from '$lib/server/import/accountMemory';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { getFormValue } from '$lib/server/net-worth/accountForm';
import { normalizeId } from '$lib/server/transactions/where';
import type { PageServerLoad } from './$types';

/** The owner's condition for remembering an answer at all (#599): it can be seen, and taken back. */
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const { rows, paging } = await rememberedAccountsPage(user.id, askedOf(url));
	return { rememberedAccounts: rows, paging };
};

export const actions: Actions = {
	/**
	 * « Oublier » on a remembered account (#599). A POST form action, so SvelteKit's origin check
	 * refuses it from another site (ASVS v5.0.0-3.5.1, v5.0.0-3.5.3).
	 *
	 * The posted id is a claim: `forgetRememberedAccount` deletes with `userId` in the same where
	 * clause, and another user's id, an unknown id and a malformed one are the same « introuvable »
	 * answer, so the response says nothing about ids the caller does not own (ASVS v5.0.0-8.2.2).
	 */
	forgetRememberedAccount: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const id = normalizeId(getFormValue(await request.formData(), 'id'));
		const result = id ? await forgetRememberedAccount(user.id, id) : 'not-found';
		if (result === 'not-found') {
			logReferenceRefused(user.id, 'remembered_account');
			return fail(404, {
				rememberedAccountError: m.settings_remembered_accounts_error_not_found(),
				field: null
			});
		}
		logSensitiveDelete(user.id, 'forget_remembered_account');
		return { rememberedAccountSuccess: m.settings_remembered_accounts_success_forgotten() };
	}
};
