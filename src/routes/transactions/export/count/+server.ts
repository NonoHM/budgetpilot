import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { receiptsInScope } from '$lib/server/export/receipts';
import { exportScope } from '$lib/server/export/scope';
import type { RequestHandler } from './$types';

/**
 * What the export beside it would hold, for its dialog. `count` is null on a regular expression: it
 * would read every row, this address spends no export, and the list the dialog opened from has the figure. The
 * receipts are found among the rows that have one.
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const scope = await exportScope(user.id, url);
	const [transactions, { count, photos, heic, bytes }] = await Promise.all([
		scope.kind === 'sql' ? prisma.transaction.count({ where: scope.where }) : null,
		receiptsInScope(user.id, scope)
	]);
	return json({ count: transactions, receipts: { count, photos, heic, bytes } });
};
