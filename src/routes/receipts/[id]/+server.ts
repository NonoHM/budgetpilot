import { error } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { receiptDownload } from '$lib/server/receipts/download';
import { readReceipt } from '$lib/server/receipts/service';
import { normalizeId } from '$lib/server/transactions/where';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params }) => {
	const user = requireUser(locals.user);
	const id = normalizeId(params.id);
	const receipt = id ? await readReceipt(user.id, id) : null;
	if (!receipt) {
		logReferenceRefused(user.id, 'receipt');
		error(404);
	}
	// authz-exempt: the member's own receipt, whose file a restore has not brought back yet
	if (!receipt.file) error(404);
	return receiptDownload(receipt, receipt.file);
};
