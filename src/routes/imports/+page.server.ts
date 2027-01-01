import { fail, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { normalizeId } from '$lib/server/transactions/where';
import { findCollidingPairs } from '$lib/server/import/collision';
import { bringBackDeleted, MAX_BROUGHT_BACK } from '$lib/server/import/bringBackDeleted';
import { deleteImportBatch } from '$lib/server/import/deleteBatch';
import type { PageServerLoad } from './$types';
import { displayAccountName } from '$lib/server/accounts/projection';
import { lockedRowsByImport, lockedRowsOf } from '$lib/server/accounts/statementLock';
import { importedCountOf } from '$lib/server/import/importedCount';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete, logSensitiveUpdate } from '$lib/server/logging/data';
import { importsPage } from '$lib/server/import/history';
import { IMPORT_SORT } from '$lib/domain/importSort';
import { parseRowsPerPage, ROWS_PER_PAGE_COOKIE } from '$lib/domain/rowsPerPage';
import { parseTableSort } from '$lib/domain/tableSort';
import { listParams } from '$lib/navigation/listAddress';
import { askedOf } from '$lib/server/database/longList';

export const load: PageServerLoad = async ({ locals, url, cookies }) => {
	const user = requireUser(locals.user);
	const cancelled = url.searchParams.get('cancelled') === '1';
	const size = parseRowsPerPage(cookies.get(ROWS_PER_PAGE_COOKIE));
	/**
	 * Imports that already doubled, found by comparing what is stored rather than what arrives.
	 *
	 * The check that runs before a write cannot help anyone whose statement was doubled before it
	 * shipped: the fingerprints are written and nothing can recompute them. The comparison itself
	 * still works, because a batch's period, its row count and its totals are all still here, and
	 * without it a user has no way to find out at all. That was the state the blind usability session
	 * ended in, with two identical imports on this very page and nothing saying so.
	 *
	 * Read on the ordinary load rather than behind an action: a warning the user has to ask for is a
	 * warning for people who already suspect.
	 */
	const collisions = await findCollidingPairs(user.id);
	// The warning names imports that may be pages away: this shows them alone. Once none is left, all.
	const repeated = url.searchParams.get('repeated') === '1' && collisions.length > 0;
	const { rows: batches, paging } = await importsPage(user.id, {
		...askedOf(url),
		perPage: size,
		sort: parseTableSort(url.searchParams.get('sort'), IMPORT_SORT),
		only: repeated
			? [...new Set(collisions.flatMap(({ first, second }) => [first.batchId, second.batchId]))]
			: undefined
	});
	const lockedRows = await lockedRowsByImport(
		user.id,
		batches.map(({ id }) => id)
	);

	return {
		cancelled,
		collisions,
		repeated,
		paging,
		size,
		batches: batches.map((batch) => ({
			id: batch.id,
			fileName: batch.fileName,
			source: batch.source,
			profile: batch.profile,
			rowCount: batch.rowCount,
			importedRows: importedCountOf(batch),
			duplicateRows: batch.duplicateRows,
			invalidRows: batch.invalidRows,
			periodStart: batch.periodStart?.toISOString().slice(0, 10) ?? null,
			periodEnd: batch.periodEnd?.toISOString().slice(0, 10) ?? null,
			createdAt: batch.createdAt.toISOString(),
			transactionCount: importedCountOf(batch),
			// #187: the rows a checked statement covers. Deleting them asks to unlock.
			lockedRows: lockedRows.get(batch.id) ?? 0,
			// PROJECTED HERE, never on the page. The substitution reads a Paraglide message, so a page
			// that computed it would need the stored name on the client to decide not to show it, and
			// sending a name the user must not see is how it ends up in a screenshot.
			accountName: batch.account ? displayAccountName(batch.account) : null,
			columnMapping: batch.columnMapping
				? {
						id: batch.columnMapping.id,
						memorisedAt: batch.columnMapping.createdAt.toISOString(),
						// `useCount` is incremented only by imports that actually produced transactions,
						// so this is how often the correspondance WORKED rather than how often it was
						// consulted. The designating run is one of them.
						useCount: batch.columnMapping.useCount
					}
				: null
		}))
	};
};

export const actions: Actions = {
	cancel: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const batchId = normalizeId(getFormValue(formData, 'batchId'));

		if (!batchId) {
			return fail(400, { error: m.imports_error_invalid() });
		}

		// The same implementation the correction path calls when it replaces the batch it was
		// launched from. The lookup moved inside it, so a database failure while resolving the batch
		// now reports `cancel_failed` where it used to surface as an unhandled error; the two 404
		// and 500 shapes the page renders are unchanged.
		// DECLARED WITHOUT AN INITIALISER, because `false` here is never read: the try assigns before
		// anything looks, and the catch returns. `no-useless-assignment` says so and it is right, and
		// a placeholder that cannot be observed is worse than none, since it reads as a default the
		// 404 branch below might fall back to.
		let deleted: number | null;
		let lockedRows: number;
		try {
			lockedRows = await lockedRowsOf(user.id, batchId);
			if (lockedRows > 0 && getFormValue(formData, 'unlock') !== '1')
				return fail(409, { lockedRows });
			deleted = await deleteImportBatch(user.id, batchId);
		} catch {
			return fail(500, { error: m.imports_error_delete_failed() });
		}
		// `null`, not falsy: a batch holding no transactions resolves and is deleted with a count of 0.
		if (deleted === null) {
			logReferenceRefused(user.id, 'import_batch');
			return fail(404, { error: m.imports_error_not_found() });
		}
		logSensitiveDelete(user.id, deleted, 'import_cancel');
		if (lockedRows > 0) logSensitiveUpdate(user.id, 'unlock_reconciled');

		// Back to the same search, order and page. A page left empty shows the one before it.
		const here = listParams(new URL(request.url));
		here.set('cancelled', '1');
		throw redirect(303, `/imports?${here}`);
	},

	// #1870: posted by the summary of an import and by the answer of a sync (`DeletedLeftOut`).
	bringBackDeleted: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		// One past the cap is enough to refuse, so a large body never becomes that many strings.
		const posted = getFormValue(formData, 'ids').split(',', MAX_BROUGHT_BACK + 1);
		const ids = [...new Set(posted.map(normalizeId).filter(Boolean))];
		const from = getFormValue(formData, 'from');
		if (ids.length === 0 || posted.length > MAX_BROUGHT_BACK || !['file', 'bank'].includes(from))
			return fail(400, { error: m.imports_error_invalid() });

		// Ids that are gone or another member's change nothing and read the same: sent twice, same answer.
		const broughtBack = await bringBackDeleted(user.id, ids, { sync: from === 'bank' });
		if (broughtBack > 0) logSensitiveUpdate(user.id, 'bring_back_deleted');
		return { broughtBack };
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value.trim() : '';
}
