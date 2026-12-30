import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

export interface ArchiveFile {
	name: string;
	/** A stream is read a block at a time, as the download takes it. */
	bytes: Uint8Array | ReadableStream<Uint8Array>;
	/** For text. A photo is compressed already. */
	compress?: boolean;
}

/**
 * A zip written while it downloads: one file, or one block of it, in memory at a time, and the next
 * one asked for only once the download has taken the last.
 */
export function zipStream(
	files: AsyncIterable<ArchiveFile> | Iterable<ArchiveFile>
): ReadableStream<Uint8Array> {
	const source =
		Symbol.asyncIterator in files ? files[Symbol.asyncIterator]() : files[Symbol.iterator]();
	let zip: Zip;
	let file: { entry: ZipDeflate | ZipPassThrough; blocks: ReadableStreamDefaultReader } | null =
		null;
	let sent = false;
	let cancelled = false;

	/** One step: the next file, or the next block of the one under way. */
	async function step() {
		if (file) {
			const { done, value } = await file.blocks.read();
			file.entry.push(done ? new Uint8Array() : value, done);
			if (done) file = null;
			return;
		}
		const next = await source.next();
		// Cancelled while it was looked for: reading it would open a file nobody closes.
		if (cancelled) {
			if (!next.done && !(next.value.bytes instanceof Uint8Array)) await next.value.bytes.cancel();
			return;
		}
		if (next.done) return zip.end();
		const { name, bytes, compress } = next.value;
		const entry = compress ? new ZipDeflate(name) : new ZipPassThrough(name);
		zip.add(markSizesAfter(entry));
		if (bytes instanceof Uint8Array) entry.push(bytes, true);
		else file = { entry, blocks: bytes.getReader() };
	}

	return new ReadableStream<Uint8Array>({
		start(controller) {
			zip = new Zip((failure, chunk, final) => {
				if (failure) return controller.error(failure);
				sent = true;
				controller.enqueue(chunk);
				if (final) controller.close();
			});
		},
		async pull() {
			sent = false;
			// A small block can stay in the compressor, and a pull that sends nothing is the last one.
			while (!sent && !cancelled) {
				// On the server, other requests get their turn between two steps. A browser has no
				// `setImmediate`, and reads its files off the page's thread.
				if ('setImmediate' in globalThis) await new Promise((resolve) => setImmediate(resolve));
				if (!cancelled) await step();
			}
		},
		async cancel() {
			cancelled = true;
			await file?.blocks.cancel();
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
