import { error, json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { exportScope } from '$lib/server/export/scope';
import type { RequestHandler } from './$types';

/** How many transactions the export beside it would hold, for the dialog opened from Settings. */
export const GET: RequestHandler = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const scope = await exportScope(user.id, url);
	// A search reads every row, and this address spends no export: the dialog behind it has none.
	if (scope.kind !== 'sql') error(400, 'Search not supported');
	return json({ count: await prisma.transaction.count({ where: scope.where }) });
};
