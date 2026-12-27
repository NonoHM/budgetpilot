import type { Prisma } from '$lib/server/database/types';
import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { logReceiptStorageFailed } from '$lib/server/logging/receipts';
import { removeReceiptFile } from './storage';

/**
 * How a receipt file leaves the disk (#1459). A database transaction cannot cover a file, so the
 * order to remove it is written WITH the deletion (`ReceiptFileRemoval`) and carried out after the
 * commit: a rollback keeps both, a crash in between is finished at the next start.
 */

/**
 * One writer at a time over a member's receipts: a write that changes nothing and holds the row
 * until the commit. False when the account is gone.
 */
export async function lockMember(tx: TransactionClient, userId: string): Promise<boolean> {
	const { count } = await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
	return count > 0;
}

/**
 * Called by every door that deletes transactions, before it does, with the same `where`, first in its
 * transaction so that MySQL's snapshot is taken under the lock. The rows
 * cascade; this is what remembers their files. `receiptDoors.spec.ts` pins the doors.
 */
export async function queueReceiptFiles(
	tx: TransactionClient,
	userId: string,
	transactions: Prisma.TransactionWhereInput = {}
): Promise<void> {
	// The lock an upload takes too (`service.ts`). Without it an upload that commits between this
	// read and the deletion leaves a file whose row cascaded away unrecorded.
	await lockMember(tx, userId);
	const receipts = await tx.receipt.findMany({
		where: { fileId: { not: null }, transaction: { ...transactions, userId } },
		select: { fileId: true }
	});
	await queueFileIds(
		tx,
		userId,
		receipts.flatMap(({ fileId }) => fileId ?? [])
	);
}

export async function queueFileIds(
	tx: TransactionClient,
	userId: string,
	fileIds: string[],
	dueAt = new Date()
): Promise<void> {
	if (fileIds.length === 0) return;
	await tx.receiptFileRemoval.createMany({
		data: fileIds.map((fileId) => ({ fileId, userId, dueAt }))
	});
}

const BATCH = 200;

/**
 * How long an order outlives a file that is not there. The file may wait on a volume that is not
 * mounted, and an empty folder in its place looks the same as a file already gone.
 */
const MISSING_FILE_PATIENCE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Carries out every removal that is due. Called after a commit that queued some and once at start.
 * It never throws: the member's deletion is already done, and an order that failed stays queued.
 */
export async function flushReceiptRemovals(): Promise<void> {
	try {
		const now = new Date();
		const givenUp = new Date(now.getTime() - MISSING_FILE_PATIENCE_MS);
		for (let after = ''; ;) {
			const due = await prisma.receiptFileRemoval.findMany({
				where: { dueAt: { lte: now }, fileId: { gt: after } },
				orderBy: { fileId: 'asc' },
				take: BATCH,
				select: { fileId: true, userId: true, dueAt: true }
			});
			const removed: string[] = [];
			for (const { fileId, userId, dueAt } of due) {
				try {
					const found = await removeReceiptFile(userId, fileId);
					if (found || dueAt <= givenUp) removed.push(fileId);
				} catch (caught) {
					logReceiptStorageFailed('remove', caught);
				}
			}
			await prisma.receiptFileRemoval.deleteMany({ where: { fileId: { in: removed } } });
			if (due.length < BATCH) return;
			after = due[due.length - 1].fileId;
		}
	} catch (caught) {
		logReceiptStorageFailed('remove', caught);
	}
}
