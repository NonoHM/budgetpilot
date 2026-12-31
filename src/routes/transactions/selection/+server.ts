import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { resolveTransactionScope } from '$lib/server/transactions/scope';
import { listSelectable } from '$lib/server/transactions/selection';
import type { RequestHandler } from './$types';

/** Every row of the filtered list, for « Select all » (#1879). `rows` is null past the limit. */
export const GET: RequestHandler = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const scope = await resolveTransactionScope(user.id, url);
	return json({ rows: scope.kind === 'invalid' ? [] : await listSelectable(scope) });
};
