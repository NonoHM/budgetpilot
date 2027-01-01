import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { receiptsInScope } from '$lib/server/export/receipts';
import { exportScope } from '$lib/server/export/scope';
import type { RequestHandler } from './$types';

/** Few rows, also to read: those filed under the category and split, with no part in it. */
async function countElsewhere(userId: string, url: URL): Promise<number> {
	const scope = await exportScope(userId, url, 'elsewhere');
	if (scope.kind === 'sql') return prisma.transaction.count({ where: scope.where });
	return (await scope.collect({ id: true, label: true })).length;
}

/**
 * What the export beside it would hold, for its dialog. `count` is null on a regular expression: it
 * would read every row, this address spends no export, and the list the dialog opened from has the figure. The
 * receipts are found among the rows that have one. `elsewhere` is how many rows of that list the file
 * leaves out (`exportScope`).
 */
export const GET: RequestHandler = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const scope = await exportScope(user.id, url);
	const [transactions, elsewhere, { count, photos, heic, bytes }] = await Promise.all([
		scope.kind === 'sql' ? prisma.transaction.count({ where: scope.where }) : null,
		scope.filters.category ? countElsewhere(user.id, url) : 0,
		receiptsInScope(user.id, scope)
	]);
	return json({ count: transactions, elsewhere, receipts: { count, photos, heic, bytes } });
};
