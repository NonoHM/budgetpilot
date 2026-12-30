import type { TransactionClient } from '$lib/server/auth';
import { queueReceiptFiles } from '$lib/server/receipts/removals';

/**
 * Deletes one transaction of this member, for the page and the API (#1804). `queueReceiptFiles` takes
 * the member's lock; the caller runs `flushReceiptRemovals` once its transaction has committed, and
 * has already asked whether a checked statement covers the row (`lockedBy`).
 */
export async function deleteTransactionWithin(
	tx: TransactionClient,
	userId: string,
	id: string
): Promise<number> {
	await queueReceiptFiles(tx, userId, { id });
	const { count } = await tx.transaction.deleteMany({ where: { id, userId } });
	return count;
}
