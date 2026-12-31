import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { askedOf } from '$lib/server/database/longList';
import {
	columnMappingsPage,
	deleteColumnMapping,
	resolveColumnMappingsPerUser
} from '$lib/server/import/mapping/store';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { getFormValue } from '$lib/server/net-worth/accountForm';
import { normalizeId } from '$lib/server/transactions/where';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const { rows, paging } = await columnMappingsPage(user.id, askedOf(url));
	return { columnMappings: rows, paging, cap: resolveColumnMappingsPerUser() };
};

export const actions: Actions = {
	/**
	 * Forgets one remembered correspondance.
	 *
	 * The id arrives from the client and is authorised against the caller inside the statement
	 * (ASVS 5.0 V8.1.1) — see `deleteColumnMapping`, which filters on `(id, userId)` rather than
	 * looking the row up and checking afterwards.
	 *
	 * A row belonging to someone else answers `not-found`, identically to one that never existed,
	 * so the response is not an oracle for whether another user's id is real.
	 */
	deleteColumnMapping: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const id = normalizeId(getFormValue(await request.formData(), 'id'));
		if (!id) {
			return fail(400, { columnMappingError: m.settings_mappings_error_invalid(), field: null });
		}
		if ((await deleteColumnMapping(user.id, id)) === 'not-found') {
			logReferenceRefused(user.id, 'column_mapping');
			return fail(404, { columnMappingError: m.settings_mappings_error_not_found(), field: null });
		}
		logSensitiveDelete(user.id, 'delete_column_mapping');
		return { columnMappingSuccess: m.settings_mappings_success_deleted() };
	}
};
