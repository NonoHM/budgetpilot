import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

export type ArchiveFile = { name: string; bytes: Uint8Array };

/**
 * A zip written while it downloads: one file in memory at a time, and the next one asked for only
 * once the download has taken the last. `compress` is for text; a photo or a PDF is compressed already.
 */
export function zipStream(
	files: AsyncIterable<ArchiveFile> | Iterable<ArchiveFile>,
	{ compress = false } = {}
): ReadableStream<Uint8Array> {
	const source =
		Symbol.asyncIterator in files ? files[Symbol.asyncIterator]() : files[Symbol.iterator]();
	let zip: Zip;
	return new ReadableStream<Uint8Array>({
		start(controller) {
			zip = new Zip((failure, chunk, final) => {
				if (failure) return controller.error(failure);
				controller.enqueue(chunk);
				if (final) controller.close();
			});
		},
		async pull() {
			// Other requests get their turn between two files.
			await new Promise((resolve) => setImmediate(resolve));
			const next = await source.next();
			if (next.done) return zip.end();
			const { name, bytes } = next.value;
			const entry = compress ? new ZipDeflate(name) : new ZipPassThrough(name);
			zip.add(markSizesAfter(entry));
			entry.push(bytes, true);
		},
		async cancel() {
			await source.return?.();
		}
	});
}

/**
 * Bit 3, « the sizes follow the data » (fflate shifts this field by one). fflate sets it in the
 * header before the entry and not in the one at the end, and LibreOffice refuses such a file. Its
 * type only lists the compression bits.
 */
export function markSizesAfter<Entry extends object>(entry: Entry): Entry {
	return Object.assign(entry, { flag: 4 });
}
