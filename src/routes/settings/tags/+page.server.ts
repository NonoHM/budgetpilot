import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { askedOf } from '$lib/server/database/longList';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { getFormValue } from '$lib/server/net-worth/accountForm';
import { deleteTag, editTag, tagsPage } from '$lib/server/tags/service';
import { normalizeId } from '$lib/server/transactions/where';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const { rows, paging } = await tagsPage(user.id, askedOf(url));
	return { tags: rows, paging };
};

/**
 * The SAME message and status whether the id never existed or belongs to another member: the service
 * already collapses both into one zero-count outcome.
 */
function notFound(userId: string) {
	logReferenceRefused(userId, 'tag');
	return fail(404, { tagsError: m.tags_error_not_found(), field: null });
}

export const actions: Actions = {
	// Tag creation deliberately has no action here: the design forbids it in Settings. A tag is
	// created only by typing a name on a transaction (see domain/tags.ts, resolveTagByName).
	editTag: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));
		if (!id) return fail(400, { tagsError: m.tags_error_invalid(), field: null });

		const result = await editTag(user.id, id, {
			name: getFormValue(formData, 'newName'),
			colorToken: getFormValue(formData, 'colorToken')
		});
		switch (result) {
			case 'ok':
				return { tagsSuccess: m.tags_success_edited() };
			case 'duplicate':
				return fail(400, { tagsError: m.tags_error_duplicate(), field: 'newName' });
			case 'empty-name':
				return fail(400, { tagsError: m.tags_error_invalid_name(), field: 'newName' });
			// Unreachable from the page, which offers the palette alone: the service is the enforcement.
			case 'invalid-color':
				return fail(400, { tagsError: m.tags_error_invalid_color(), field: 'colorToken' });
			case 'not-found':
				return notFound(user.id);
		}
	},

	deleteTag: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const id = normalizeId(getFormValue(await request.formData(), 'id'));
		if (!id) return fail(400, { tagsError: m.tags_error_invalid(), field: null });

		if ((await deleteTag(user.id, id)) === 'not-found') return notFound(user.id);
		logSensitiveDelete(user.id, 'delete_tag');
		return { tagsSuccess: m.tags_success_deleted() };
	}
};
