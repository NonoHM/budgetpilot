import { CATEGORY_SET_BY, categorySetBy, type CategorySetBy } from '$lib/domain/categorySetBy';
import { applyKindSign } from '$lib/domain/transaction';
import { MAX_SELECTED, type SelectedRow } from '$lib/domain/transactionSelection';
import { withMemberLock } from '$lib/server/database/memberTransaction';
import { prisma } from '$lib/server/db';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { manualCategoryUpdate } from './manualCategory';
import { EFFECTIVE_CATEGORY_SELECT } from './nature';
import type { TransactionScope } from './scope';
import { matchedMagnitude, resolveTransactionType } from './totals';
import { normalizeId } from './where';

/** The ids a page posts for its ticked rows. Null for anything else: refused whole, never trimmed. */
export function parseSelectedIds(raw: string): string[] | null {
	const ids = raw.split(',', MAX_SELECTED + 1);
	if (ids.length > MAX_SELECTED || ids.some((id) => !id || normalizeId(id) !== id)) return null;
	return [...new Set(ids)];
}

/**
 * Every row of a filtered list, for « Select all »: its id and the amount its line shows, or null
 * past what one action may change.
 */
export async function listSelectable(
	scope: Exclude<TransactionScope, { kind: 'invalid' }>
): Promise<SelectedRow[] | null> {
	const select = {
		id: true,
		label: true,
		amountCents: true,
		currency: true,
		exponent: true,
		type: true,
		...EFFECTIVE_CATEGORY_SELECT
	} as const;
	const rows =
		scope.kind === 'scan'
			? await scope.collect(select)
			: await prisma.transaction.findMany({ where: scope.where, select, take: MAX_SELECTED + 1 });
	if (rows.length > MAX_SELECTED) return null;
	const nameKey = scope.filters.category ? computeNameKey(scope.filters.category) : null;
	return rows.map((row) => ({
		id: row.id,
		amountCents: applyKindSign(matchedMagnitude(row, nameKey), resolveTransactionType(row)),
		currency: row.currency,
		exponent: row.exponent
	}));
}

/** One row a filing changed: the category it was pinned to, and who had pinned it. */
interface FiledRow {
	id: string;
	/** Null: it had no pin, its category was its file's own. */
	from: string | null;
	by: CategorySetBy | null;
}
export interface FilingRecord {
	to: string;
	rows: FiledRow[];
}

export type FilingResult = {
	/** The name the category has now. */
	category: string;
	filed: number;
	/** Put there by the member before, so not written again. */
	already: number;
	/** Left as they were because their parts carry their categories. */
	split: number;
	/** Gone, or changed while this ran. */
	missed: number;
	undo: FilingRecord;
};

/**
 * Files the ticked transactions in one category (#1879), as `saveManualCategory` does one. Null when
 * the category is not the member's.
 *
 * The page names rows, and every id is looked up with the member's own: one that is not theirs is
 * left out and logged. Each write repeats the pin it read, so the undo record says what was there.
 */
export async function fileSelected(
	userId: string,
	ids: string[],
	categoryId: string
): Promise<FilingResult | null> {
	const result = await withMemberLock(userId, async (tx) => {
		const categories = await tx.category.findMany({
			where: { userId },
			select: { id: true, name: true }
		});
		const target = categories.find(({ id }) => id === categoryId);
		if (!target) return null;
		const targetKey = computeNameKey(target.name);
		const idOf = new Map(categories.map(({ id, name }) => [computeNameKey(name), id]));

		const rows = await tx.transaction.findMany({
			where: { userId, id: { in: ids } },
			select: {
				id: true,
				manualCategoryKey: true,
				manualCategorySource: true,
				manualCategorySourceKey: true,
				splits: { select: { id: true }, take: 1 }
			}
		});
		const undo: FilingRecord = { to: target.id, rows: [] };
		let filed = 0;
		let already = 0;
		let split = 0;
		for (const row of rows) {
			if (row.splits.length > 0) {
				split += 1;
				continue;
			}
			const by = categorySetBy(row);
			// One that a rule or its file put there is written: from now on the member chose it.
			if (by === 'member' && row.manualCategoryKey === targetKey) {
				already += 1;
				continue;
			}
			const { count } = await tx.transaction.updateMany({
				where: {
					id: row.id,
					userId,
					splits: { none: {} },
					manualCategoryKey: row.manualCategoryKey,
					manualCategorySource: row.manualCategorySource,
					manualCategorySourceKey: row.manualCategorySourceKey
				},
				data: manualCategoryUpdate(target.name, 'member')
			});
			if (count === 0) continue;
			filed += 1;
			// A pin on a name no category has (a restored file) cannot be put back: it is not offered.
			const from = row.manualCategoryKey === null ? null : idOf.get(row.manualCategoryKey);
			if (from !== undefined)
				undo.rows.push({ id: row.id, from, by: by === 'unknown' ? null : by });
		}
		return {
			found: rows.length,
			answer: {
				category: target.name,
				filed,
				already,
				split,
				missed: ids.length - filed - already - split,
				undo
			}
		};
	});
	if (!result) {
		logReferenceRefused(userId, 'category');
		return null;
	}
	if (result.found < ids.length) logReferenceRefused(userId, 'transaction');
	return result.answer;
}

/** The record as the page posts it back. Null for any other shape. */
export function parseFilingRecord(raw: string): FilingRecord | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	const isId = (value: unknown): value is string =>
		typeof value === 'string' && value !== '' && normalizeId(value) === value;
	if (typeof parsed !== 'object' || parsed === null) return null;
	const { to, rows } = parsed as Record<string, unknown>;
	if (!isId(to) || !Array.isArray(rows) || rows.length === 0 || rows.length > MAX_SELECTED)
		return null;
	const seen = new Set<string>();
	const read: FiledRow[] = [];
	for (const row of rows) {
		if (typeof row !== 'object' || row === null) return null;
		const { id, from, by } = row as Record<string, unknown>;
		if (!isId(id) || seen.has(id) || !(from === null || isId(from))) return null;
		const author = by === null ? null : CATEGORY_SET_BY.find((known) => known === by);
		if (author === undefined) return null;
		seen.add(id);
		read.push({ id, from, by: author });
	}
	return { to, rows: read };
}

/**
 * Puts back what a filing replaced, on the rows that still hold what it wrote. A row changed or split
 * since is left and counted, and so is one whose former category was deleted since. Names are read
 * now: a category renamed since comes back under its new name. A second undo changes nothing.
 */
export async function undoFiling(
	userId: string,
	record: FilingRecord
): Promise<{ undone: number; kept: number }> {
	const { undone, foreign } = await withMemberLock(userId, async (tx) => {
		const categories = await tx.category.findMany({
			where: { userId },
			select: { id: true, name: true }
		});
		const nameOf = new Map(categories.map(({ id, name }) => [id, name]));
		const target = nameOf.get(record.to);
		const owned = await tx.transaction.count({
			where: { userId, id: { in: record.rows.map(({ id }) => id) } }
		});
		let undone = 0;
		if (target !== undefined) {
			const key = computeNameKey(target);
			for (const { id, from, by } of record.rows) {
				const former = from === null ? null : nameOf.get(from);
				if (former === undefined) continue;
				const { count } = await tx.transaction.updateMany({
					where: {
						id,
						userId,
						splits: { none: {} },
						manualCategoryKey: key,
						manualCategorySource: 'member',
						manualCategorySourceKey: key
					},
					data: manualCategoryUpdate(former, by)
				});
				undone += count;
			}
		}
		return { undone, foreign: owned < record.rows.length };
	});
	if (foreign) logReferenceRefused(userId, 'transaction');
	return { undone, kept: record.rows.length - undone };
}
