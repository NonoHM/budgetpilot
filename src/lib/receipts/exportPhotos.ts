import { RECEIPT_FORMATS, type ReceiptFormat } from '$lib/domain/receipts/file';
import { exportedFormat, type PhotoTarget } from '$lib/domain/receipts/photoFormats';
import { readZipEntry, zipEntries } from '$lib/zip/read';
import { zipStream, type ArchiveFile } from '$lib/zip/stream';
import { redrawPhoto } from './photo';

const FORMATS = Object.entries(RECEIPT_FORMATS) as [ReceiptFormat, { extension: string }][];

/** The name of this entry once turned into `target`, or null when it stays as it is. */
function nameAfter(name: string, target: PhotoTarget): string | null {
	const dot = name.lastIndexOf('.') + 1;
	const format = FORMATS.find(([, { extension }]) => extension === name.slice(dot))?.[0];
	if (!format || exportedFormat(format, target) === format) return null;
	return name.slice(0, dot) + RECEIPT_FORMATS[target].extension;
}

/**
 * An export with its photos turned into `target`, one at a time, everything else unchanged. The
 * server has already written the names they take here into the list, so a photo that cannot be
 * turned gives null rather than a list that names a file the archive does not hold.
 */
export async function convertPhotos(
	file: Blob,
	target: PhotoTarget,
	signal: AbortSignal,
	onProgress: (done: number, total: number) => void
): Promise<Blob | null> {
	const entries = ((await zipEntries(file)) ?? []).map((entry) => ({
		entry,
		renamed: nameAfter(entry.name, target)
	}));
	const total = entries.filter(({ renamed }) => renamed).length;
	if (total === 0) return file;

	let done = 0;
	let unreadable = false;
	onProgress(done, total);
	async function* files(): AsyncGenerator<ArchiveFile> {
		for (const { entry, renamed } of entries) {
			signal.throwIfAborted();
			let bytes: Blob | null = await readZipEntry(file, entry);
			if (renamed) {
				bytes = await redrawPhoto(bytes, target);
				unreadable = !bytes;
				if (!bytes) throw new Error('unreadable photo');
				onProgress(++done, total);
			}
			yield {
				name: renamed ?? entry.name,
				bytes: bytes.stream(),
				compress: entry.packedSize < entry.size
			};
		}
	}
	try {
		return await new Response(zipStream(files()) as ReadableStream<Uint8Array<ArrayBuffer>>).blob();
	} catch (cause) {
		if (unreadable) return null;
		throw cause;
	}
}
