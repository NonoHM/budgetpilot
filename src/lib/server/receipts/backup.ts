import { RECEIPT_FORMATS, receiptFileName } from '$lib/domain/receipts/file';
import { RECEIPTS_FOLDER } from '$lib/domain/receipts/archive';
import type { TransactionClient } from '$lib/server/auth';
import type { ArchiveFile } from '$lib/zip/stream';
import type { BackupExport } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { lockMember, queueFileIds } from './removals';
import { readReceiptFile } from './storage';

/** Receipts leaving with a backup and coming back with one (#1459). */

/**
 * The files of the receipts the exported JSON lists, read one at a time. Named so that a folder of
 * them can be used without the app: the date, the member's own name, then the id that makes it
 * unique. The date is the transaction's, or the day it was added for one that has none yet. One missing from the disk is left out, and its row says so when the backup is restored.
 */
export async function* archivedReceiptFiles(
	userId: string,
	listed: BackupExport['receipts']
): AsyncGenerator<ArchiveFile & { bytes: Uint8Array }> {
	const rows = await prisma.receipt.findMany({
		where: { userId, fileId: { not: null } },
		select: { id: true, fileId: true, createdAt: true, transaction: { select: { date: true } } }
	});
	const byId = new Map(rows.map((row) => [row.id, row]));
	for (const { id, fileName, format } of listed) {
		const row = byId.get(id);
		const bytes = row?.fileId ? await readReceiptFile(userId, row.fileId) : null;
		if (!row || !bytes) continue;
		const { extension } = RECEIPT_FORMATS[format];
		const day = (row.transaction?.date ?? row.createdAt).toISOString().slice(0, 10);
		const base = fileName.slice(0, -(extension.length + 1));
		yield { name: `${RECEIPTS_FOLDER}/${day}_${base}_${id}.${extension}`, bytes };
	}
}

type HeldReceipt = { fileId: string; format: keyof typeof RECEIPT_FORMATS; sizeBytes: number };

/**
 * The files this member holds, by the hash of their bytes. Called before the restore's purge, which
 * deletes the rows itself: the ones with no transaction do not cascade from one.
 */
export async function takeHeldReceipts(
	tx: TransactionClient,
	userId: string
): Promise<Map<string, HeldReceipt[]>> {
	await lockMember(tx, userId);
	const held = new Map<string, HeldReceipt[]>();
	const rows = await tx.receipt.findMany({
		where: { userId, fileId: { not: null } },
		select: { fileId: true, sha256: true, format: true, sizeBytes: true }
	});
	for (const { fileId, sha256, format, sizeBytes } of rows) {
		if (fileId === null) continue;
		held.set(sha256, [...(held.get(sha256) ?? []), { fileId, format, sizeBytes }]);
	}
	return held;
}

/**
 * Writes the backup's receipts. One whose bytes are already here takes their file back, each file
 * once; any other waits for the archive with no file. A file no receipt took goes with the data the
 * restore replaced.
 */
export async function restoreReceipts(
	tx: TransactionClient,
	userId: string,
	receipts: BackupExport['receipts'],
	transactionIds: Map<string, string>,
	held: Map<string, HeldReceipt[]>
): Promise<void> {
	if (receipts.length > 0) {
		await tx.receipt.createMany({
			data: receipts.map((receipt) => {
				const file = held.get(receipt.sha256)?.pop();
				const format = file?.format ?? receipt.format;
				return {
					userId,
					transactionId: restoredTransaction(receipt.transactionId, transactionIds),
					createdAt: receipt.createdAt ? new Date(receipt.createdAt) : undefined,
					fileId: file?.fileId ?? null,
					// An uploaded file never passed the attach form, so its names are cleaned here too.
					fileName: receiptFileName(receipt.fileName, format),
					format,
					sizeBytes: file?.sizeBytes ?? receipt.sizeBytes,
					sha256: receipt.sha256
				};
			})
		});
	}
	const untaken = [...held.values()].flat().map(({ fileId }) => fileId);
	await queueFileIds(tx, userId, untaken);
}

/** Null for a receipt that waited for one. A missing id would otherwise make an attached one wait. */
function restoredTransaction(id: string | null, restored: Map<string, string>): string | null {
	if (id === null) return null;
	const transactionId = restored.get(id);
	if (!transactionId) throw new Error('a receipt names a transaction that was not restored');
	return transactionId;
}
