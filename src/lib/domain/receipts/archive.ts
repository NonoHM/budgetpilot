/**
 * A backup with receipts is a zip: the usual JSON file, and each receipt beside it (#1459). It is
 * opened in the member's BROWSER, which sends the JSON and then the receipts one by one, so no
 * upload is larger than one receipt and the server never unpacks an archive.
 *
 * The table at the end of the file is the only thing read to find the entries. Scanning for the
 * marks between them finds the ones INSIDE a receipt too: a PDF may hold a zip.
 */

export const BACKUP_JSON_NAME = 'budgetpilot-backup.json';
export const RECEIPTS_FOLDER = 'receipts';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END_LENGTH = 22;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;

export type ArchivedReceipt = { size: number; read: () => Promise<Blob> };
export type BackupArchive = { json: Blob; receipts: ArchivedReceipt[] };

type Entry = {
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

async function entriesOf(file: Blob): Promise<Entry[] | null> {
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

	const entries: Entry[] = [];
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
async function readEntry(file: Blob, entry: Entry): Promise<Blob> {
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

/** Null when the file is not a backup archive. */
export async function readBackupArchive(file: Blob): Promise<BackupArchive | null> {
	const entries = await entriesOf(file);
	if (!entries) return null;
	// A folder of its own around the files is what unpacking and zipping again adds; `__MACOSX` and
	// dotfiles are what a Mac adds beside them.
	const ours = entries
		.map((entry) => ({ entry, path: entry.name.split('/') }))
		.filter(({ path }) => path[0] !== '__MACOSX' && !path[path.length - 1].startsWith('.'));
	const json = ours.find(({ path }) => path[path.length - 1] === BACKUP_JSON_NAME);
	if (!json) return null;
	try {
		return {
			json: await readEntry(file, json.entry),
			receipts: ours
				.filter(({ entry, path }) => path[path.length - 2] === RECEIPTS_FOLDER && entry.size > 0)
				.map(({ entry }) => ({ size: entry.size, read: () => readEntry(file, entry) }))
		};
	} catch {
		return null;
	}
}
