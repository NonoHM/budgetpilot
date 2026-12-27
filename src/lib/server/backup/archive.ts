import { Zip, ZipPassThrough } from 'fflate';
import { BACKUP_JSON_NAME } from '$lib/domain/receipts/archive';

export type ArchiveFile = { name: string; bytes: Uint8Array };

/**
 * The export as a zip, for a member who has receipts (#1459). Stored, never compressed: a photo or a
 * PDF is compressed already. Written while it downloads, one file in memory at a time, and the next
 * one read only once the download has taken the last.
 */
export function backupArchive(
	json: string,
	files: AsyncIterable<ArchiveFile>
): ReadableStream<Uint8Array> {
	const source = files[Symbol.asyncIterator]();
	let zip: Zip;
	const add = (name: string, bytes: Uint8Array) => {
		const entry = new ZipPassThrough(name);
		zip.add(entry);
		entry.push(bytes, true);
	};
	return new ReadableStream<Uint8Array>({
		start(controller) {
			zip = new Zip((failure, chunk, final) => {
				if (failure) return controller.error(failure);
				controller.enqueue(chunk);
				if (final) controller.close();
			});
			add(BACKUP_JSON_NAME, new TextEncoder().encode(json));
		},
		async pull() {
			const next = await source.next();
			if (next.done) zip.end();
			else add(next.value.name, next.value.bytes);
		},
		async cancel() {
			await source.return?.();
		}
	});
}
