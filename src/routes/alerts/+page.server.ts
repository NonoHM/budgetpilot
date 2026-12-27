import type { Actions } from '@sveltejs/kit';
import { markAlertsSeen, readInbox } from '$lib/server/alerts/inbox';
import { requireUser } from '$lib/server/auth';
import type { PageServerLoad } from './$types';

// Reads only: a link hovered or preloaded runs this too, and must not mark anything seen.
export const load: PageServerLoad = ({ locals }) => readInbox(requireUser(locals.user).id);

export const actions: Actions = {
	seen: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const keys = (await request.formData()).getAll('key');
		await markAlertsSeen(
			user.id,
			keys.filter((key) => typeof key === 'string')
		);
		return { seen: true };
	}
};
