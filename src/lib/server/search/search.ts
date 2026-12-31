import { normalizeForMatch } from '$lib/domain/normalize';
import { transactionAccounts } from '$lib/server/transactions/accountOptions';
import { namedWhenFew } from '$lib/server/transactions/fewMatches';
import { EFFECTIVE_CATEGORY_SELECT, getEffectiveCategory } from '$lib/server/transactions/nature';
import { resolveTransactionScope } from '$lib/server/transactions/scope';
import { resolveTransactionType } from '$lib/server/transactions/totals';
import { prisma } from '$lib/server/db';

/** Rows shown in the window: the full list is Transactions, one press away. */
export const SEARCH_TRANSACTION_LIMIT = 3;
/** One letter matches nearly every row and means nothing yet. */
const MIN_QUERY_LENGTH = 2;
/** The filters a phrase can name (`phraseQuery`). */
const FILTERS = ['category', 'from', 'tag', 'account', 'type'];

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
 * The latest transactions that the filters in `url` keep, read by the resolver of the Transactions
 * page itself: what the window lists is what « See all » opens. No further read once the reader has
 * moved on: this runs as the member types.
 */
export async function searchTransactions(
	userId: string,
	url: URL,
	signal?: AbortSignal
): Promise<{ rows: FoundTransaction[]; more: boolean }> {
	const none = { rows: [], more: false };
	const scope = await resolveTransactionScope(userId, url);
	// A regular expression is slow to run on every row: this answers while the member types.
	if (scope.kind !== 'sql') return none;
	const { query } = scope.filters;
	// No filter at all is not a search.
	if (
		!FILTERS.some((name) => url.searchParams.get(name)) &&
		normalizeForMatch(query).length < MIN_QUERY_LENGTH
	) {
		return none;
	}
	const count = query ? await prisma.transaction.count({ where: scope.where }) : null;
	if (signal?.aborted) return none;
	const where = count === null ? scope.where : await namedWhenFew(userId, scope.where, count);
	if (signal?.aborted || where === null) return none;
	const found = await prisma.transaction.findMany({
		where,
		orderBy: [{ date: 'desc' }, { id: 'desc' }],
		take: SEARCH_TRANSACTION_LIMIT + 1,
		select: { id: true }
	});
	const ids = found.map(({ id }) => id);
	if (signal?.aborted || ids.length === 0) return none;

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
