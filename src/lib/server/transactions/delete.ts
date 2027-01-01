import type { TransactionClient } from '$lib/server/auth';
import { rememberDeletion } from '$lib/server/import/deletedTransactions';
import { queueReceiptFiles } from '$lib/server/receipts/removals';

/**
 * Deletes one transaction of this member, for the page and the API (#1804). `queueReceiptFiles` takes
 * the member's lock; the caller runs `flushReceiptRemovals` once its transaction has committed, and
 * has already asked whether a checked statement covers the row (`lockedBy`). The next sync or import
 * leaves the row out (#1870).
 */
export async function deleteTransactionWithin(
	tx: TransactionClient,
	userId: string,
	id: string
): Promise<number> {
	await queueReceiptFiles(tx, userId, { id });
	await rememberDeletion(tx, userId, id);
	const { count } = await tx.transaction.deleteMany({ where: { id, userId } });
	return count;
}
