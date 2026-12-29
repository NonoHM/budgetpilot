import { MAX_CATEGORY_NAME_LENGTH } from '$lib/domain/categories';
import type { TransactionClient } from '$lib/server/auth';
import { computeNameKey } from '$lib/server/naming/nameKey';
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
