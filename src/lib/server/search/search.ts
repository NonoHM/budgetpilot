import { setImmediate as nextTurn } from 'node:timers/promises';
import { normalizeForMatch } from '$lib/domain/normalize';
import { transactionAccounts } from '$lib/server/transactions/accountOptions';
import { forEachTransactionBatch } from '$lib/server/transactions/batch';
import { EFFECTIVE_CATEGORY_SELECT, getEffectiveCategory } from '$lib/server/transactions/nature';
import { filterTransactionsByQuery } from '$lib/server/transactions/search';
import { resolveTransactionType } from '$lib/server/transactions/totals';
import { normalizeSearch } from '$lib/server/transactions/where';
import { prisma } from '$lib/server/db';

/** Rows shown in the window: the full list is Transactions, one press away. */
export const SEARCH_TRANSACTION_LIMIT = 3;
/** One letter matches nearly every row and means nothing yet. */
const MIN_QUERY_LENGTH = 2;

/** What a member named themselves, each leading to its own transactions. */
export async function searchableNames(userId: string) {
	const [categories, accounts, tags] = await Promise.all([
		prisma.category.findMany({
			where: { userId },
			orderBy: { name: 'asc' },
			select: { id: true, name: true }
		}),
		transactionAccounts(userId),
		prisma.tag.findMany({
			where: { userId },
			orderBy: { name: 'asc' },
			select: { id: true, name: true }
		})
	]);
	return { categories, accounts, tags };
}

export interface FoundTransaction {
	id: string;
	date: string;
	label: string;
	/** `null` on a split row: it has several, and one of them alone would be false. */
	category: string | null;
	/** Signed by direction, since an imported expense is stored positive. */
	amountMinor: number;
	currency: string;
	exponent: number;
}

/**
 * The latest transactions whose label holds `rawQuery`, by the rule of the Transactions filter
 * « See all » opens. The scan stops at the first row past the limit, or when the reader has moved
 * on: this runs as the member types.
 */
export async function searchTransactions(
	userId: string,
	rawQuery: string,
	signal?: AbortSignal
): Promise<{ rows: FoundTransaction[]; more: boolean }> {
	const query = normalizeSearch(rawQuery);
	if (normalizeForMatch(query).length < MIN_QUERY_LENGTH) return { rows: [], more: false };

	const ids: string[] = [];
	await forEachTransactionBatch({ userId }, { id: true, label: true }, async (batch) => {
		// SQLite answers without leaving the current turn: without this pause no other request is served
		// before the last row, and the reader's leaving is never heard.
		await nextTurn();
		if (signal?.aborted) return false;
		for (const { id } of filterTransactionsByQuery(batch, query, 'contains')) {
			ids.push(id);
			if (ids.length > SEARCH_TRANSACTION_LIMIT) return false;
		}
	});
	if (signal?.aborted || ids.length === 0) return { rows: [], more: false };

	const rows = await prisma.transaction.findMany({
		where: { userId, id: { in: ids.slice(0, SEARCH_TRANSACTION_LIMIT) } },
		orderBy: [{ date: 'desc' }, { id: 'desc' }],
		select: {
			id: true,
			date: true,
			label: true,
			amountCents: true,
			currency: true,
			exponent: true,
			type: true,
			...EFFECTIVE_CATEGORY_SELECT
		}
	});
	return {
		rows: rows.map((row) => ({
			id: row.id,
			date: row.date.toISOString().slice(0, 10),
			label: row.label,
			category: row.splits.length > 0 ? null : getEffectiveCategory(row),
			amountMinor:
				resolveTransactionType(row) === 'income'
					? Math.abs(row.amountCents)
					: -Math.abs(row.amountCents),
			currency: row.currency,
			exponent: row.exponent
		})),
		more: ids.length > SEARCH_TRANSACTION_LIMIT
	};
}
