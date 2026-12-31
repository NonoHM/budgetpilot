import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';

/**
 * How many transactions each category actually holds, keyed by `Category.id`.
 *
 * A transaction's category is its EFFECTIVE one — `manualCategory ?? category.name`, the rule
 * `getEffectiveCategory` states and that every money read in this app already obeys. `/categories`
 * used to read `Category._count.transactions` instead, which is `Transaction.categoryId` alone.
 *
 * Those two are not close to each other, and the gap is not an edge case: `manualCategory` is what
 * EVERY categorisation rule writes and what every hand classification writes, while `categoryId`
 * keeps pointing at whatever the import assigned (« Non catégorisé », usually) because the column
 * is NOT NULL and nothing repoints it. So a category built up entirely by rules reported ZERO
 * transactions — measured on the real screen: « Factures & énergie — 0 transactions », deleted with
 * the no-transactions message, eleven categorisations destroyed.
 *
 * ONE grouped read for the whole page, not one count per category: a row per pair of (pin, imported
 * category), which one index holds in full (#1907). Two reads, the second filtered on
 * `manualCategory` and grouped by `categoryId`, had no such index: MariaDB opened the table once per
 * transaction, 12 s for 1,000,000 of them. Each pair then goes to one category, by the precedence:
 *
 *   - pinned:    `manualCategoryKey` = the category's `nameKey` — wherever `categoryId` points.
 *   - inherited: `categoryId` = the category, and no manual pin to override it, so a transaction
 *     moved by hand is not counted under the category it was imported into.
 *
 * « No pin » is read from the key and not from `manualCategory`: the two are null together
 * (`manualCategoryUpdate`, and the boot backfill for older rows).
 *
 * The join is on the FOLDED KEY, never on displayed text: a rule that wrote "factures" belongs to
 * the "Factures" being counted, exactly as `renameCategoryReferences` treats it, and a raw-text
 * SQL equality would answer differently on MariaDB than on SQLite and PostgreSQL (CLAUDE.md).
 *
 * The key is COMPUTED from the name here rather than read from `Category.nameKey`, which is
 * nullable: a row predating that column would silently match nothing and report zero, which is the
 * exact failure this function exists to remove. Same choice the rule count two lines above it in
 * `/categories`' own load already makes.
 *
 * Split parts are deliberately NOT folded in. This answers « how many transactions », which is what
 * the screen says and what the delete moves; a part's category is guarded separately, and deleting
 * a category referenced by a part is refused outright rather than repointed.
 */
export async function readEffectiveCategoryCounts(
	userId: string,
	client: TransactionClient = prisma
): Promise<Map<string, number>> {
	const [categories, groups] = await Promise.all([
		// Read here rather than taken as a parameter, so this function is one await for a caller and
		// can join its existing fan-out instead of waiting behind it. `Category` is small and already
		// indexed by `userId`; `/categories`' own load reading it twice costs less than the round trip
		// this saves, and far less than letting the page and the delete message combine the two halves
		// independently.
		client.category.findMany({ where: { userId }, select: { id: true, name: true } }),
		client.transaction.groupBy({
			by: ['manualCategoryKey', 'categoryId'],
			where: { userId },
			_count: { _all: true }
		})
	]);

	const pinnedByKey = new Map<string, number>();
	const inheritedById = new Map<string, number>();
	for (const { manualCategoryKey, categoryId, _count } of groups) {
		if (manualCategoryKey === null) inheritedById.set(categoryId, _count._all);
		else
			pinnedByKey.set(manualCategoryKey, (pinnedByKey.get(manualCategoryKey) ?? 0) + _count._all);
	}

	return new Map(
		categories.map((category) => [
			category.id,
			(pinnedByKey.get(computeNameKey(category.name)) ?? 0) + (inheritedById.get(category.id) ?? 0)
		])
	);
}

/**
 * The same figure for ONE category, so the delete's success message and the page's count can never
 * disagree — they are the same computation, not two that happen to match today. The delete used to
 * count `categoryId` alone while its own transaction ALSO cleared every `manualCategoryKey` row
 * three lines below, so it destroyed precisely what it had not counted and then reported the
 * count.
 */
export async function countTransactionsInCategory(
	userId: string,
	categoryId: string
): Promise<number> {
	const counts = await readEffectiveCategoryCounts(userId);
	return counts.get(categoryId) ?? 0;
}
