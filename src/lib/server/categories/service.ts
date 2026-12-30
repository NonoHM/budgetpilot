import { MAX_CATEGORY_NAME_LENGTH } from '$lib/domain/categories';
import type { TransactionClient } from '$lib/server/auth';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { isReservedCategoryName } from './nameMatch';
import { renameCategoryReferences } from './references';

/** What `/categories` and the API (#1800) both hold a category to. */

/**
 * The name as stored, or why it is none. Whether another category has it is `findCategoryByTypedName`'s
 * question.
 */
export function parseCategoryName(
	typed: string
): { name: string } | { refused: 'invalid' | 'reserved' } {
	const name = typed.trim().replace(/\s+/g, ' ');
	if (!name || name.length > MAX_CATEGORY_NAME_LENGTH) return { refused: 'invalid' };
	return isReservedCategoryName(name) ? { refused: 'reserved' } : { name };
}

/**
 * The category's name is a foreign key in five other columns; they all move here, in the caller's
 * transaction. See `references.ts` for which, and for the 0-cents budget figure that a partial
 * rename produced.
 *
 * The caller holds the member's lock (`lockMember`) and the old name is read HERE, under it: with one
 * read earlier, a rename that commits in between leaves the budget and the rules on a name that no
 * category has (#1800). False when the category is gone.
 */
export async function renameCategoryWithin(
	tx: TransactionClient,
	userId: string,
	id: string,
	newName: string
): Promise<boolean> {
	const category = await tx.category.findFirst({ where: { id, userId }, select: { name: true } });
	if (!category) return false;
	const oldKey = computeNameKey(category.name);
	const newKey = computeNameKey(newName);
	// `defaultKey` is deliberately NOT written: since #162 the column is a tombstone nothing reads
	// (see prisma/schema.prisma).
	await tx.category.update({ where: { id, userId }, data: { name: newName, nameKey: newKey } });
	await renameCategoryReferences(tx, { userId, oldKey, newName, newKey });
	return true;
}

/**
 * The name to store for a category found as `typed` before the caller took the member's lock: the one
 * it has now if a rename committed since (#1837), else the spelling typed. Null when it is gone.
 */
export async function heldCategoryName(
	tx: TransactionClient,
	userId: string,
	id: string,
	typed: string
): Promise<string | null> {
	const held = await tx.category.findFirst({ where: { id, userId }, select: { name: true } });
	if (!held) return null;
	return computeNameKey(held.name) === computeNameKey(typed) ? typed : held.name;
}

/**
 * Deletes a category, for the page and the API (#1804), and says how many budgets went with it; null
 * when it is gone. Its transactions move to `fallbackId`, « not categorized », and never go. One that a
 * split uses is refused by its foreign key: the caller asks first, to say so.
 *
 * The caller holds the member's lock and the name is read HERE, under it: a rename that committed since
 * (#1800) would leave the pins and the budget behind, on a name that no category has.
 */
export async function deleteCategoryWithin(
	tx: TransactionClient,
	userId: string,
	id: string,
	fallbackId: string
): Promise<number | null> {
	const held = await tx.category.findFirst({ where: { id, userId }, select: { name: true } });
	if (!held) return null;
	const deletedKey = computeNameKey(held.name);
	await tx.transaction.updateMany({
		where: { categoryId: id, userId },
		data: { categoryId: fallbackId }
	});
	// Keyed, like the rename above: a budget or a pin written as "courses" belongs to the "Courses" being
	// deleted and must not survive it.
	await tx.transaction.updateMany({
		where: { userId, manualCategoryKey: deletedKey },
		data: manualCategoryUpdate(null, null)
	});
	await tx.categoryNatureMapping.deleteMany({ where: { userId, categoryNameKey: deletedKey } });
	const budgets = await tx.monthlyBudget.deleteMany({
		where: { userId, categoryNameKey: deletedKey }
	});
	await tx.category.delete({ where: { id, userId } });
	return budgets.count;
}
