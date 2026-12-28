import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { exportScope } from '$lib/server/export/scope';
import type { RequestHandler } from './$types';

/** How many transactions the export beside it would hold, for the dialog opened from Settings. */
export const GET: RequestHandler = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const scope = await exportScope(user.id, url);
	const count =
		scope.kind === 'sql'
			? await prisma.transaction.count({ where: scope.where })
			: (await scope.collect({ label: true })).length;
	return json({ count });
};
