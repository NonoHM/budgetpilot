import { randomBytes } from 'node:crypto';
import {
	mkdir,
	open,
	readdir,
	readFile,
	rename,
	rmdir,
	stat,
	unlink,
	type FileHandle
} from 'node:fs/promises';
import { join, resolve } from 'node:path';

/**
 * Where receipt files live (#1459): `<BP_RECEIPTS_DIR>/<userId>/<fileId>`, outside anything the
 * server publishes. Both parts of the path are made by this application, never taken from a request,
 * and are still held to their shape here, so no caller can turn either into a path (ASVS
 * v5.0.0-5.3.2). The directory is private to the account the server runs as.
 */

/** `/data/receipts` in the image (Dockerfile); from source, beside the checkout's own database. */
const DEFAULT_DIRECTORY = 'receipts';

const SAFE_PART = /^[A-Za-z0-9_-]{1,191}$/;

export const newFileId = (): string => randomBytes(16).toString('hex');

export function receiptsDirectory(): string {
	return resolve(process.env.BP_RECEIPTS_DIR?.trim() || DEFAULT_DIRECTORY);
}

function memberDirectory(userId: string): string {
	if (!SAFE_PART.test(userId)) throw new Error('unexpected member id in a receipt path');
	return join(receiptsDirectory(), userId);
}

function pathOf(userId: string, fileId: string): string {
	if (!SAFE_PART.test(fileId)) throw new Error('unexpected file id in a receipt path');
	return join(memberDirectory(userId), fileId);
}

const isMissing = (caught: unknown) => (caught as NodeJS.ErrnoException)?.code === 'ENOENT';

/** Whole or absent: written beside its name, flushed to the disk, then renamed onto it. */
export async function writeReceiptFile(
	userId: string,
	fileId: string,
	bytes: Uint8Array
): Promise<void> {
	const path = pathOf(userId, fileId);
	await mkdir(memberDirectory(userId), { recursive: true, mode: 0o700 });
	const handle = await open(`${path}.part`, 'w', 0o600);
	try {
		await handle.writeFile(bytes);
		await handle.sync();
	} finally {
		await handle.close();
	}
	await rename(`${path}.part`, path);
}

/** Null when the file is not there, which a database copied without its receipts produces. */
export async function readReceiptFile(
	userId: string,
	fileId: string
): Promise<Buffer<ArrayBuffer> | null> {
	try {
		return await readFile(pathOf(userId, fileId));
	} catch (caught) {
		if (isMissing(caught)) return null;
		throw caught;
	}
}

const READ_BYTES = 64 * 1024;

/**
 * The same file, read as the client takes it: a slow download, or a hundred at once, holds one block
 * each and not the whole file. Opened at the first read, so an answer nobody reads leaves nothing open.
 */
export async function openReceiptFile(
	userId: string,
	fileId: string
): Promise<{ size: number; stream: ReadableStream<Uint8Array> } | null> {
	const path = pathOf(userId, fileId);
	try {
		const { size } = await stat(path);
		return { size, stream: streamOf(path) };
	} catch (caught) {
		if (isMissing(caught)) return null;
		throw caught;
	}
}

function streamOf(path: string): ReadableStream<Uint8Array> {
	let handle: FileHandle | undefined;
	return new ReadableStream(
		{
			async pull(controller) {
				try {
					handle ??= await open(path);
					const { bytesRead, buffer } = await handle.read(new Uint8Array(READ_BYTES));
					if (bytesRead > 0) return controller.enqueue(buffer.subarray(0, bytesRead));
				} catch (caught) {
					await handle?.close();
					throw caught;
				}
				await handle.close();
				controller.close();
			},
			cancel: () => handle?.close()
		},
		{ highWaterMark: 0 }
	);
}

/** The files this member has on the disk. */
export async function presentReceiptFiles(userId: string): Promise<Set<string>> {
	try {
		return new Set(await readdir(memberDirectory(userId)));
	} catch (caught) {
		if (isMissing(caught)) return new Set();
		throw caught;
	}
}

/** False when there was nothing to remove. */
export async function removeReceiptFile(userId: string, fileId: string): Promise<boolean> {
	const path = pathOf(userId, fileId);
	let found = false;
	for (const target of [path, `${path}.part`]) {
		try {
			await unlink(target);
			found = true;
		} catch (caught) {
			if (!isMissing(caught)) throw caught;
		}
	}
	// The member's own directory once it is empty, so a deleted account leaves no trace of its id.
	await rmdir(memberDirectory(userId)).catch(() => {});
	return found;
}
