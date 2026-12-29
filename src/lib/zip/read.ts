/**
 * Opens an archive in the member's browser. The table at the end of the file is the only thing read
 * to find the entries. Scanning for the marks between them finds the ones INSIDE a file too: a PDF
 * may hold a zip.
 */

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END_LENGTH = 22;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;

export type ZipEntry = {
	name: string;
	method: number;
	packedSize: number;
	size: number;
	offset: number;
};

const viewOf = async (blob: Blob) => new DataView(await blob.arrayBuffer());

export async function isZip(file: Blob): Promise<boolean> {
	const head = await viewOf(file.slice(0, 4));
	return head.byteLength === 4 && head.getUint32(0, true) === LOCAL;
}

/** Null when the file is not an archive. */
export async function zipEntries(file: Blob): Promise<ZipEntry[] | null> {
	const tailStart = Math.max(0, file.size - END_LENGTH - MAX_COMMENT);
	const tail = await viewOf(file.slice(tailStart));
	let end = tail.byteLength - END_LENGTH;
	// The mark counts only where its comment length reaches exactly the end of the file.
	while (
		end >= 0 &&
		(tail.getUint32(end, true) !== END ||
			end + END_LENGTH + tail.getUint16(end + 20, true) !== tail.byteLength)
	) {
		end--;
	}
	if (end < 0) return null;
	const count = tail.getUint16(end + 10, true);
	const start = tail.getUint32(end + 16, true);
	const table = await viewOf(file.slice(start, start + tail.getUint32(end + 12, true)));

	const entries: ZipEntry[] = [];
	for (let at = 0; entries.length < count;) {
		if (at + 46 > table.byteLength || table.getUint32(at, true) !== CENTRAL) return null;
		const nameLength = table.getUint16(at + 28, true);
		const next = at + 46 + nameLength + table.getUint16(at + 30, true) + table.getUint16(at + 32, true); // prettier-ignore
		if (next > table.byteLength) return null;
		entries.push({
			name: new TextDecoder().decode(new Uint8Array(table.buffer, at + 46, nameLength)),
			method: table.getUint16(at + 10, true),
			packedSize: table.getUint32(at + 20, true),
			size: table.getUint32(at + 24, true),
			offset: table.getUint32(at + 42, true)
		});
		at = next;
	}
	return entries;
}

/** The entry's bytes, unpacked no further than the size the table states. */
export async function readZipEntry(file: Blob, entry: ZipEntry): Promise<Blob> {
	const header = await viewOf(file.slice(entry.offset, entry.offset + 30));
	if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL) throw new Error('no entry');
	const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
	const packed = file.slice(start, start + entry.packedSize);
	if (entry.method === STORED) return packed;
	if (entry.method !== DEFLATED) throw new Error('unknown compression');

	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	const reader = packed.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
	for (let part = await reader.read(); !part.done; part = await reader.read()) {
		size += part.value.byteLength;
		if (size > entry.size) {
			await reader.cancel();
			throw new Error('more than the stated size');
		}
		chunks.push(part.value);
	}
	return new Blob(chunks);
}
