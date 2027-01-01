import type { TransactionClient } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import { accountlessKeyHash } from './dedupeRecompute';

/**
 * What a member deleted among the transactions of a bank or a file, so that the next sync or import
 * leaves it out (#1870). Actual Budget and Firefly III compare with the deleted row itself, which they
 * keep; here only a hash of its key and its day stay.
 */

/** Before the row goes, in the same transaction. Nothing for a row with no key: no file brings it. */
export async function rememberDeletion(
	tx: TransactionClient,
	userId: string,
	id: string
): Promise<void> {
	const row = await tx.transaction.findFirst({
		where: { id, userId },
		select: { accountId: true, date: true, dedupeKey: true }
	});
	const keyHash = accountlessKeyHash(row?.dedupeKey);
	if (!row || !keyHash) return;
	const { accountId, date } = row;
	await tx.deletedTransaction.upsert({
		where: { accountId_keyHash: { accountId, keyHash } },
		update: { date },
		create: { userId, accountId, keyHash, date }
	});
}

/** The deletion that keeps a row with this key out of this account, or null. */
export async function findDeletion(
	userId: string,
	accountId: string,
	dedupeKey: string
): Promise<string | null> {
	const keyHash = accountlessKeyHash(dedupeKey);
	if (!keyHash) return null;
	const deletion = await prisma.deletedTransaction.findFirst({
		where: { userId, accountId, keyHash },
		select: { id: true }
	});
	return deletion?.id ?? null;
}
