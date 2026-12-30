import { fail, type Actions } from '@sveltejs/kit';
import { MAX_RECEIPTS_PER_MEMBER } from '$lib/domain/receipts/limits';
import { receiptRefusalLabel } from '$lib/i18n/receiptLabel';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { getFormValue } from '$lib/server/net-worth/accountForm';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveCreate, logSensitiveDelete } from '$lib/server/logging/data';
import { proposeTransactions } from '$lib/server/receipts/proposals';
import { receiptMaxBytes } from '$lib/server/receipts/quota';
import { readReceiptFile } from '$lib/server/receipts/received';
import { deleteReceipt, keepReceipt, listWaitingReceipts } from '$lib/server/receipts/service';
import { throughUploadGate } from '$lib/server/receipts/uploadGate';
import { normalizeId } from '$lib/server/transactions/where';
import type { PageServerLoad } from './$types';

const PAGE_SIZE = 50;

/** The receipts kept without a transaction (#1759). `show` grows by one page at a time. */
export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const asked = Math.trunc(Number(url.searchParams.get('show'))) || PAGE_SIZE;
	const show = Math.min(Math.max(asked, PAGE_SIZE), MAX_RECEIPTS_PER_MEMBER);
	return {
		waiting: await listWaitingReceipts(user.id, show),
		next: show + PAGE_SIZE,
		receiptMaxBytes: receiptMaxBytes()
	};
};

async function keep(userId: string, request: Request) {
	const file = await readReceiptFile(await request.formData());
	const result =
		'reason' in file ? { ok: false as const, ...file } : await keepReceipt(userId, file);
	if (!result.ok) {
		const receiptError = receiptRefusalLabel(result.reason, receiptMaxBytes() / 1_000_000);
		return fail(400, { receiptError });
	}
	logSensitiveCreate(userId, 'keep_receipt');
	return { receiptKept: result.id };
}

export const actions: Actions = {
	/** One file per request, as on a transaction. */
	keep: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const answer = await throughUploadGate(user.id, request, () => keep(user.id, request));
		return answer ?? fail(429, { receiptError: m.receipts_error_busy() });
	},

	/**
	 * Which transactions a receipt may belong to. Reads only: a POST because an amount typed by a
	 * member has no place in an address, which logs and the history keep.
	 */
	propose: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const receiptId = normalizeId(getFormValue(formData, 'receiptId'));
		const amount = getFormValue(formData, 'amount') ?? '';
		const result = receiptId ? await proposeTransactions(user.id, receiptId, amount) : null;
		if (result?.ok) return { proposed: result.transactions };
		if (result?.reason === 'amount') {
			return fail(400, { receiptError: m.dashboard_error_invalid_amount() });
		}
		logReferenceRefused(user.id, 'receipt');
		return fail(404, { receiptError: m.receipts_error_moved() });
	},

	delete: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const receiptId = normalizeId(getFormValue(await request.formData(), 'receiptId'));
		if (!receiptId || !(await deleteReceipt(user.id, receiptId))) {
			logReferenceRefused(user.id, 'receipt');
			return fail(404, { receiptError: m.receipts_error_gone() });
		}
		logSensitiveDelete(user.id, 'delete_receipt');
		return { receiptDeleted: true };
	}
};
