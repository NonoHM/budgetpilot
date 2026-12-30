import { createHash } from 'node:crypto';
import {
	cleanReceipt,
	detectReceiptFormat,
	receiptFileName,
	type ReceiptFormat
} from '$lib/domain/receipts/file';
import {
	MAX_RECEIPT_BYTES,
	MAX_RECEIPTS_PER_MEMBER,
	MAX_RECEIPTS_PER_TRANSACTION
} from '$lib/domain/receipts/limits';
import type { TransactionClient } from '$lib/server/auth';
import type { Prisma } from '$lib/server/database/types';
import { isTransientWriteConflict, withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { logReceiptStorageFailed } from '$lib/server/logging/receipts';
import { memberQuotaBytes, receiptMaxBytes } from './quota';
import { flushReceiptRemovals, lockMember, queueFileIds } from './removals';
import { newFileId, openReceiptFile, presentReceiptFiles, writeReceiptFile } from './storage';

/**
 * Receipts attached to a transaction (#1459). Every lookup names the member in the same `where`,
 * through the transaction, so a reference to someone else's reads as one that does not exist.
 */

export type ReceiptRefusal =
	/** The transaction is not this member's, or no longer there. */
	| 'transaction'
	| 'empty'
	| 'too-large'
	| 'format'
	| 'damaged'
	| 'too-many'
	| 'full'
	| 'storage'
	/** A restore's file that no receipt of this member is waiting for. */
	| 'unexpected';

export type ReceiptResult = { ok: true; id: string } | { ok: false; reason: ReceiptRefusal };

const refused = (reason: ReceiptRefusal): ReceiptResult => ({ ok: false, reason });

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

type Accepted = { bytes: Uint8Array; format: ReceiptFormat; sha256: string };

/** The one door bytes come through, for an upload and for a restored backup alike. */
function accept(received: Uint8Array, maxBytes: number): Accepted | { reason: ReceiptRefusal } {
	if (received.length === 0) return { reason: 'empty' };
	if (received.length > maxBytes) return { reason: 'too-large' };
	const format = detectReceiptFormat(received);
	if (!format) return { reason: 'format' };
	const bytes = cleanReceipt(received, format);
	if (!bytes) return { reason: 'damaged' };
	// Again: closing a picture cut before its end adds two bytes.
	if (bytes.length > maxBytes) return { reason: 'too-large' };
	return { bytes, format, sha256: sha256(bytes) };
}

/** Longer than any request lives: how long an upload has before its own clean-up order is due. */
const UPLOAD_GRACE_MS = 60 * 60 * 1000;

class Refusal extends Error {
	constructor(readonly reason: ReceiptRefusal) {
		super(reason);
	}
}

/** Writes the row of a receipt, under the id given or one of its own. */
type RecordReceipt = (tx: TransactionClient, id?: string) => Promise<string>;
/**
 * Commits `record` under the member's lock, or answers the id an earlier request recorded: the file
 * of this one has no row then, and goes with the first clean-up once its grace ended.
 */
export type ReceiptCommit = (record: RecordReceipt) => Promise<string>;

const commitAlone =
	(userId: string): ReceiptCommit =>
	(record) =>
		withConcurrentWriteRetry(
			() =>
				prisma.$transaction(async (tx) => {
					// The member's row is locked first, so two uploads count one after the other and the
					// limits below cannot both pass on the last free place.
					if (!(await lockMember(tx, userId))) throw new Refusal('transaction');
					return record(tx);
				}),
			isTransientWriteConflict
		);

/**
 * Bytes first, row last, and an order to remove the bytes standing until the row exists. Whatever
 * interrupts it, a crash included, ends with both or with neither.
 */
async function store(
	userId: string,
	accepted: Accepted,
	record: (tx: TransactionClient, fileId: string, id?: string) => Promise<string>,
	commit: ReceiptCommit = commitAlone(userId)
): Promise<ReceiptResult> {
	const fileId = newFileId();
	await prisma.receiptFileRemoval.create({
		data: { fileId, userId, dueAt: new Date(Date.now() + UPLOAD_GRACE_MS) }
	});
	let reason: ReceiptRefusal;
	try {
		await writeReceiptFile(userId, fileId, accepted.bytes);
		const id = await commit(async (tx, given) => {
			const id = await record(tx, fileId, given);
			const { count } = await tx.receiptFileRemoval.deleteMany({ where: { fileId } });
			// Already carried out, by a server that slept through the grace: the file is gone.
			if (count === 0) throw new Refusal('storage');
			return id;
		});
		return { ok: true, id };
	} catch (caught) {
		if (caught instanceof Refusal) reason = caught.reason;
		else if ((caught as NodeJS.ErrnoException)?.syscall) {
			logReceiptStorageFailed('write', caught);
			reason = 'storage';
		} else {
			await cancel(fileId);
			throw caught;
		}
	}
	await cancel(fileId);
	return refused(reason);
}

/** The upload did not happen: its file goes now rather than when the grace ends. */
async function cancel(fileId: string): Promise<void> {
	await prisma.receiptFileRemoval.updateMany({ where: { fileId }, data: { dueAt: new Date() } });
	await flushReceiptRemovals();
}

/**
 * For an upload, every receipt counts, those a restore still waits for included: the place is
 * theirs. For a file that comes back, only the files that are here, or the ones still to come would
 * refuse the first.
 */
async function assertRoom(
	tx: TransactionClient,
	userId: string,
	added: number,
	{ share = 1, returning }: { share?: number; returning?: string } = {}
): Promise<void> {
	const { count, bytes } = returning
		? await presentReceipts(tx, userId, returning)
		: await allReceipts(tx, userId);
	if (count >= MAX_RECEIPTS_PER_MEMBER * share) throw new Refusal('full');
	if (bytes + added > memberQuotaBytes() * share) throw new Refusal('full');
}

async function allReceipts(tx: TransactionClient, userId: string) {
	const { _sum, _count } = await tx.receipt.aggregate({
		where: { transaction: { userId } },
		_sum: { sizeBytes: true },
		_count: true
	});
	return { count: _count, bytes: _sum.sizeBytes ?? 0 };
}

async function presentReceipts(tx: TransactionClient, userId: string, except: string) {
	const rows = await tx.receipt.findMany({
		where: { transaction: { userId }, id: { not: except }, fileId: { not: null } },
		select: { fileId: true, sizeBytes: true }
	});
	const onDisk = await presentReceiptFiles(userId);
	const here = rows.filter(({ fileId }) => onDisk.has(fileId!));
	return { count: here.length, bytes: here.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0) };
}

export async function attachReceipt(
	userId: string,
	transactionId: string,
	file: { name: string; bytes: Uint8Array },
	{ commit, share }: { commit?: ReceiptCommit; share?: number } = {}
): Promise<ReceiptResult> {
	const accepted = accept(file.bytes, receiptMaxBytes());
	if ('reason' in accepted) return refused(accepted.reason);
	// Before a byte reaches the disk, so a wrong reference costs nothing; decided again below.
	const owned = await prisma.transaction.count({ where: { id: transactionId, userId } });
	if (owned === 0) return refused('transaction');

	const record = async (tx: TransactionClient, fileId: string, id?: string) => {
		const transaction = await tx.transaction.findFirst({
			where: { id: transactionId, userId },
			select: { _count: { select: { receipts: true } } }
		});
		if (!transaction) throw new Refusal('transaction');
		if (transaction._count.receipts >= MAX_RECEIPTS_PER_TRANSACTION) throw new Refusal('too-many');
		await assertRoom(tx, userId, accepted.bytes.length, { share });
		const created = await tx.receipt.create({
			data: {
				id,
				transactionId,
				fileId,
				fileName: receiptFileName(file.name, accepted.format),
				format: accepted.format,
				sizeBytes: accepted.bytes.length,
				sha256: accepted.sha256
			},
			select: { id: true }
		});
		return created.id;
	};
	return store(userId, accepted, record, commit);
}

const RECEIPT_FIELDS = {
	id: true,
	fileId: true,
	fileName: true,
	format: true,
	sizeBytes: true
} as const;

/** `available` is false when the row is there and its bytes are not: a restore not finished. */
export async function listReceipts(userId: string, transactionId: string) {
	const receipts = await prisma.receipt.findMany({
		where: { transactionId, transaction: { userId } },
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
		select: RECEIPT_FIELDS
	});
	if (receipts.length === 0) return [];
	const present = await presentReceiptFiles(userId);
	return receipts.map(({ fileId, ...receipt }) => ({
		...receipt,
		available: fileId !== null && present.has(fileId)
	}));
}

export type ReceiptItem = Awaited<ReturnType<typeof listReceipts>>[number];

/** Null for a receipt that is not this member's; `file` null for one whose file is not here. */
export async function readReceipt(userId: string, id: string) {
	const receipt = await prisma.receipt.findFirst({
		where: { id, transaction: { userId } },
		select: RECEIPT_FIELDS
	});
	if (!receipt) return null;
	const { fileId, fileName, format } = receipt;
	return { fileName, format, file: fileId ? await openReceiptFile(userId, fileId) : null };
}

/** True when a receipt of this member was deleted, its file with it. */
export async function deleteReceipt(userId: string, id: string): Promise<boolean> {
	const deleted = await prisma.$transaction(async (tx) => {
		await lockMember(tx, userId);
		return deleteReceiptWithin(tx, userId, id);
	});
	if (deleted) await flushReceiptRemovals();
	return deleted;
}

/**
 * The same in a caller's transaction, which holds the member's lock and calls `flushReceiptRemovals`
 * once it has committed (#1804).
 */
export async function deleteReceiptWithin(
	tx: TransactionClient,
	userId: string,
	id: string
): Promise<boolean> {
	const receipt = await tx.receipt.findFirst({
		where: { id, transaction: { userId } },
		select: { fileId: true }
	});
	if (!receipt) return false;
	const { count } = await tx.receipt.deleteMany({ where: { id, transaction: { userId } } });
	if (count === 0) return false;
	if (receipt.fileId) await queueFileIds(tx, userId, [receipt.fileId]);
	return true;
}

// ── A restored backup ─────────────────────────────────────────────────────────────────────────

/** As many as one link to the list can carry; the others come as these are dealt with. */
const LINKED_TRANSACTIONS = 50;

/**
 * The receipts of this member that have no file here: the size of each, which tells the browser
 * which files of an archive are worth sending, and the transactions they are on.
 */
export async function missingReceipts(userId: string): Promise<MissingReceipts> {
	const receipts = await prisma.receipt.findMany({
		where: { transaction: { userId } },
		orderBy: { id: 'asc' },
		select: { fileId: true, sizeBytes: true, transactionId: true }
	});
	if (receipts.length === 0) return { sizes: [], transactionIds: [] };
	const present = await presentReceiptFiles(userId);
	const missing = receipts.filter(({ fileId }) => fileId === null || !present.has(fileId));
	return {
		sizes: missing.map(({ sizeBytes }) => sizeBytes),
		transactionIds: [...new Set(missing.map(({ transactionId }) => transactionId))].slice(0, LINKED_TRANSACTIONS) // prettier-ignore
	};
}

export type MissingReceipts = { sizes: number[]; transactionIds: string[] };

/**
 * Gives a receipt its file back, from the archive the member's browser is reading. The bytes choose
 * the row, by their hash, among the member's own receipts with no file, so nothing the client says
 * is trusted. They then pass the same checks as an upload, and what is stored is what those checks
 * produced: a later version that cleans more rewrites the hash with it.
 */
export async function returnReceiptFile(
	userId: string,
	received: Uint8Array
): Promise<ReceiptResult> {
	// The ceiling rather than the setting: what was stored once is not lost to a lower limit.
	const accepted = accept(received, MAX_RECEIPT_BYTES);
	if ('reason' in accepted) return refused(accepted.reason);
	const candidates = await prisma.receipt.findMany({
		// The second hash is the first one once stored, so a file sent again finds its row.
		where: { sha256: { in: [sha256(received), accepted.sha256] }, transaction: { userId } },
		orderBy: { id: 'asc' },
		select: { id: true, fileId: true, fileName: true }
	});
	const present = await presentReceiptFiles(userId);
	const waiting = candidates.find(({ fileId }) => fileId === null || !present.has(fileId));
	// Sent twice, or the end of an interrupted restore: the file is already home.
	if (!waiting) return candidates[0] ? { ok: true, id: candidates[0].id } : refused('unexpected');

	const data = {
		fileName: receiptFileName(waiting.fileName, accepted.format),
		format: accepted.format,
		sizeBytes: accepted.bytes.length,
		sha256: accepted.sha256
	};
	const own = { id: waiting.id, fileId: waiting.fileId, transaction: { userId } };
	if (waiting.fileId) return putBack(userId, waiting.fileId, accepted.bytes, own, data);
	return store(userId, accepted, async (tx, fileId) => {
		await assertRoom(tx, userId, accepted.bytes.length, { returning: waiting.id });
		const { count } = await tx.receipt.updateMany({ where: own, data: { ...data, fileId } });
		if (count === 0) throw new Refusal('unexpected');
		return waiting.id;
	});
}

/**
 * Under the name its row already holds. The first file may only be out of reach, on a volume that is
 * not mounted: with a name of its own the new one would leave the first with no row, or, once the
 * volume is back, be the one that cannot be read. Written under the member's lock, which a deletion
 * takes too, so whatever deletes the row afterwards finds the file.
 */
async function putBack(
	userId: string,
	fileId: string,
	bytes: Uint8Array,
	own: Prisma.ReceiptWhereInput & { id: string },
	data: Prisma.ReceiptUpdateManyMutationInput
): Promise<ReceiptResult> {
	try {
		await withConcurrentWriteRetry(
			() =>
				prisma.$transaction(async (tx) => {
					await lockMember(tx, userId);
					await assertRoom(tx, userId, bytes.length, { returning: own.id });
					const { count } = await tx.receipt.updateMany({ where: own, data });
					if (count === 0) throw new Refusal('unexpected');
					await writeReceiptFile(userId, fileId, bytes);
				}),
			isTransientWriteConflict
		);
		return { ok: true, id: own.id };
	} catch (caught) {
		if (caught instanceof Refusal) return refused(caught.reason);
		if (!(caught as NodeJS.ErrnoException)?.syscall) throw caught;
		logReceiptStorageFailed('write', caught);
		return refused('storage');
	}
}
