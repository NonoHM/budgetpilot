/**
 * What a receipt file is allowed to be, read from its own bytes (#1459).
 *
 * Nothing here decodes a picture: an image decoder is the part of an upload path with a history of
 * memory-safety defects, and it would be a native dependency. Each format is a container, so the
 * container is walked and rebuilt with only the parts a picture needs. A part this file does not
 * know is dropped, never kept, so a new metadata block is removed before anyone has heard of it.
 *
 * `cleanReceipt` returns null for a file whose structure does not hold, and cleaning what is already
 * clean changes nothing: a restored backup goes through the same function.
 */

export const RECEIPT_FORMATS = {
	jpeg: { mediaType: 'image/jpeg', extension: 'jpg' },
	png: { mediaType: 'image/png', extension: 'png' },
	webp: { mediaType: 'image/webp', extension: 'webp' },
	heic: { mediaType: 'image/heic', extension: 'heic' },
	pdf: { mediaType: 'application/pdf', extension: 'pdf' }
} as const;

export type ReceiptFormat = keyof typeof RECEIPT_FORMATS;

/** The formats every current browser draws, so the panel can show the picture itself. */
export const isPreviewable = (format: ReceiptFormat): boolean =>
	format === 'jpeg' || format === 'png' || format === 'webp';

type Bytes = Uint8Array<ArrayBufferLike>;

/**
 * How many parts (segments, chunks, boxes, places) one file may hold. A camera writes tens, a PNG a
 * few thousand. A file made of empty parts could hold millions, each one an object to allocate.
 */
const MAX_PARTS = 20_000;
type Count = () => void;
function partCount(): Count {
	let parts = 0;
	return () => {
		parts += 1;
		if (parts > MAX_PARTS) throw new RangeError('too many parts');
	};
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** ISO/IEC 23008-12: the brands of a still picture coded in HEVC. AVIF shares the container. */
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis']);

const text = (bytes: Bytes, start: number, end: number) =>
	String.fromCharCode(...bytes.subarray(start, end));
const startsWith = (bytes: Bytes, prefix: readonly number[]) =>
	prefix.every((value, index) => bytes[index] === value);
const viewOf = (bytes: Bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function detectReceiptFormat(bytes: Bytes): ReceiptFormat | null {
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
	if (startsWith(bytes, PNG_SIGNATURE)) return 'png';
	if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WEBP') return 'webp';
	if (text(bytes, 4, 8) === 'ftyp' && heicBrand(bytes)) return 'heic';
	// First byte, not « within the first 1024 » as some readers allow: a file that starts as
	// something else is something else to the next program that opens it.
	if (text(bytes, 0, 5) === '%PDF-') return 'pdf';
	return null;
}

function heicBrand(bytes: Bytes): boolean {
	if (bytes.length < 16) return false;
	const end = Math.min(viewOf(bytes).getUint32(0), bytes.length, 256);
	// The major brand, then the compatible ones after the four-byte version.
	for (let at = 8; at + 4 <= end; at += at === 8 ? 8 : 4) {
		if (HEIC_BRANDS.has(text(bytes, at, at + 4))) return true;
	}
	return false;
}

const CLEANERS: Record<ReceiptFormat, (bytes: Bytes) => Bytes | null> = {
	jpeg: cleanJpeg,
	png: cleanPng,
	webp: cleanWebp,
	heic: cleanHeic,
	pdf: (bytes) => (text(bytes, Math.max(0, bytes.length - 1024), bytes.length).includes('%%EOF') ? bytes : null) // prettier-ignore
};

export function cleanReceipt(bytes: Bytes, format: ReceiptFormat): Bytes | null {
	try {
		return CLEANERS[format](bytes);
	} catch (caught) {
		// A length pointing past the end, which is the DataView's own bounds check, or too many parts.
		if (caught instanceof RangeError) return null;
		throw caught;
	}
}

function concat(parts: Bytes[]): Bytes {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

// ── JPEG ──────────────────────────────────────────────────────────────────────────────────────

const latin1 = (value: string) => Uint8Array.from(value, (char) => char.charCodeAt(0));
const EXIF_ID = 'Exif\0\0';

function cleanJpeg(bytes: Bytes): Bytes | null {
	const view = viewOf(bytes);
	const count = partCount();
	const kept: Bytes[] = [];
	let jfif: Bytes | null = null;
	let orientation = 1;
	let scanned = false;
	let at = 2;

	while (at < bytes.length) {
		if (bytes[at] !== 0xff) return null;
		const marker = bytes[at + 1];
		if (marker === 0xff) {
			at += 1; // a fill byte
			continue;
		}
		// Whatever follows the end is not the picture: a phone appends a video there.
		if (marker === 0xd9) break;
		if (marker === undefined || marker === 0 || (marker >= 0xd0 && marker <= 0xd8)) return null;

		count();
		const length = view.getUint16(at + 2);
		const end = at + 2 + length;
		if (length < 2 || end > bytes.length) return null;
		const segment = bytes.subarray(at, end);
		const id = text(bytes, at + 4, Math.min(at + 16, end));

		if (marker === 0xe0) {
			// Rebuilt without the thumbnail it may carry.
			if (id.startsWith('JFIF\0') && length >= 16) {
				jfif = concat([Uint8Array.of(0xff, 0xe0, 0, 16), segment.subarray(4, 16), Uint8Array.of(0, 0)]); // prettier-ignore
			}
		} else if (marker === 0xe1) {
			if (id.startsWith(EXIF_ID)) orientation = readOrientation(segment.subarray(10));
		} else if (
			// Tables, frames and scans are the picture; two application blocks change its colours.
			marker < 0xe0
				? marker >= 0xc0
				: (marker === 0xe2 && id === 'ICC_PROFILE\0') || (marker === 0xee && id.startsWith('Adobe'))
		) {
			kept.push(segment);
		}
		at = end;

		if (marker === 0xda) {
			scanned = true;
			const start = at;
			// Coded data runs to the next marker that is neither a stuffed FF nor a restart.
			while (
				at < bytes.length &&
				!(bytes[at] === 0xff && bytes[at + 1] !== 0 && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7)) // prettier-ignore
			)
				at += 1;
			kept.push(bytes.subarray(start, at));
		}
	}
	if (!scanned) return null;
	return concat([
		Uint8Array.of(0xff, 0xd8),
		...(jfif ? [jfif] : []),
		...(orientation > 1 ? [orientationSegment(orientation)] : []),
		...kept,
		Uint8Array.of(0xff, 0xd9)
	]);
}

/** Exif tag 0x0112 of the first directory, or 1 (upright) when it says nothing usable. */
function readOrientation(tiff: Bytes): number {
	if (tiff.length < 14) return 1;
	const little = text(tiff, 0, 2) === 'II';
	const view = viewOf(tiff);
	const directory = view.getUint32(4, little);
	if (directory + 2 > tiff.length) return 1;
	const entries = view.getUint16(directory, little);
	for (let index = 0; index < entries; index += 1) {
		const entry = directory + 2 + index * 12;
		if (entry + 12 > tiff.length) return 1;
		if (view.getUint16(entry, little) !== 0x0112) continue;
		const value = view.getUint16(entry + 8, little);
		return value >= 1 && value <= 8 ? value : 1;
	}
	return 1;
}

/** The one fact kept from the Exif block, or a photo taken upright shows on its side. */
function orientationSegment(orientation: number): Bytes {
	const body = concat([
		latin1(EXIF_ID),
		latin1('MM\0*'),
		Uint8Array.of(0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0)
	]);
	return concat([Uint8Array.of(0xff, 0xe1, 0, body.length + 2), body]);
}

// ── PNG ───────────────────────────────────────────────────────────────────────────────────────

const PNG_KEPT = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'bKGD', 'pHYs']); // prettier-ignore

function cleanPng(bytes: Bytes): Bytes | null {
	const view = viewOf(bytes);
	const count = partCount();
	const kept: Bytes[] = [bytes.subarray(0, 8)];
	let pixels = false;
	for (let at = 8; ;) {
		count();
		const end = at + 12 + view.getUint32(at);
		if (end > bytes.length) return null;
		const type = text(bytes, at + 4, at + 8);
		if (at === 8 && type !== 'IHDR') return null;
		if (type === 'IDAT') pixels = true;
		if (PNG_KEPT.has(type)) kept.push(bytes.subarray(at, end));
		// An upper-case first letter marks a chunk the picture cannot be read without.
		else if (type[0] >= 'A' && type[0] <= 'Z') return null;
		if (type === 'IEND') return pixels ? concat(kept) : null;
		at = end;
	}
}

// ── WebP ──────────────────────────────────────────────────────────────────────────────────────

const WEBP_KEPT = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP', 'ANIM']);
/** Where a frame sits, its size, its duration. */
const FRAME_HEADER = 16;
/** VP8X flags: Exif 0x08 and XMP 0x04 announce chunks that are no longer there. */
const WEBP_METADATA_FLAGS = 0x0c;

function cleanWebp(bytes: Bytes): Bytes | null {
	const view = viewOf(bytes);
	const fileEnd = view.getUint32(4, true) + 8;
	if (fileEnd > bytes.length) return null;
	const kept = webpChunks(bytes.subarray(0, fileEnd), 12, false, partCount());
	if (!kept?.picture) return null;
	const out = concat([bytes.subarray(0, 12), ...kept.chunks]);
	viewOf(out).setUint32(4, out.length - 8, true);
	return out;
}

/**
 * The chunks worth keeping from `at` to the end. A frame of an animation holds chunks of its own,
 * never another frame: each level would copy everything inside it once more.
 */
function webpChunks(
	bytes: Bytes,
	at: number,
	inFrame: boolean,
	count: Count
): { chunks: Bytes[]; picture: boolean } | null {
	const view = viewOf(bytes);
	const chunks: Bytes[] = [];
	let picture = false;
	while (at + 8 <= bytes.length) {
		count();
		const length = view.getUint32(at + 4, true);
		const end = at + 8 + length + (length % 2);
		if (end > bytes.length) return null;
		const type = text(bytes, at, at + 4);
		if (type === 'ANMF') {
			if (inFrame || length < FRAME_HEADER) return null;
			const frame = webpChunks(bytes.subarray(at + 8, end), FRAME_HEADER, true, count);
			if (!frame) return null;
			const body = concat([bytes.subarray(at, at + 8 + FRAME_HEADER), ...frame.chunks]);
			viewOf(body).setUint32(4, body.length - 8, true);
			chunks.push(body);
			picture ||= frame.picture;
		} else if (WEBP_KEPT.has(type)) {
			const chunk = bytes.slice(at, end);
			if (type === 'VP8X') chunk[8] &= ~WEBP_METADATA_FLAGS;
			chunks.push(chunk);
			picture ||= type === 'VP8 ' || type === 'VP8L';
		}
		at = end;
	}
	return { chunks, picture };
}

// ── HEIC ──────────────────────────────────────────────────────────────────────────────────────

/** Coded pictures and the items that assemble them. Exif, XMP (`mime`) and the rest are blanked. */
const HEIC_PICTURE_ITEMS = new Set(['hvc1', 'lhv1', 'grid', 'iden', 'iovl', 'tmap']);

/** What describes and places the coded pictures: at the top, inside `meta`, among the properties. */
const HEIC_BOXES = new Set(['ftyp', 'meta', 'mdat']);
const HEIC_META_BOXES = new Set(['hdlr', 'pitm', 'iinf', 'iloc', 'iref', 'iprp', 'idat', 'dinf', 'grpl']); // prettier-ignore
const HEIC_PROPERTIES = new Set(['hvcC', 'lhvC', 'ispe', 'pixi', 'colr', 'pasp', 'clap', 'irot', 'imir', 'auxC', 'oinf', 'tols', 'lsel', 'clli', 'mdcv', 'cclv', 'amve', 'rloc', 'a1op', 'a1lx']); // prettier-ignore

/** A camera writes one data box, and at most one more inside `meta`. */
const HEIC_MAX_DATA_BOXES = 8;

type Box = { type: string; start: number; body: number; end: number };
type Range = { start: number; end: number };

function boxesIn(bytes: Bytes, start: number, end: number, count: Count): Box[] | null {
	const view = viewOf(bytes);
	const boxes: Box[] = [];
	for (let at = start; at < end;) {
		count();
		if (at + 8 > end) return null;
		let size = view.getUint32(at);
		let body = at + 8;
		if (size === 1) {
			size = readUint(view, at + 8, 8);
			body = at + 16;
		} else if (size === 0) size = end - at;
		if (size < body - at || at + size > end) return null;
		boxes.push({ type: text(bytes, at + 4, at + 8), start: at, body, end: at + size });
		at += size;
	}
	return boxes;
}

/**
 * Offsets inside a HEIC point at absolute positions, so nothing moves: metadata is overwritten where
 * it stands. Every byte of a data box that no picture item claims is blanked too, which covers what
 * the item list does not mention, and so is every box and property this file does not know.
 */
function cleanHeic(bytes: Bytes): Bytes | null {
	const count = partCount();
	const top = boxesIn(bytes, 0, bytes.length, count);
	const metas = top?.filter((box) => box.type === 'meta');
	if (!top || metas?.length !== 1) return null;
	const [meta] = metas;
	const inner = boxesIn(bytes, meta.body + 4, meta.end, count);
	const only = (type: string) => {
		const found = inner?.filter((box) => box.type === type) ?? [];
		return found.length === 1 ? found[0] : null;
	};
	const iinf = only('iinf');
	const iloc = only('iloc');
	if (!inner || !iinf || !iloc) return null;

	const items = itemTypes(bytes, iinf, count);
	const located = itemRanges(bytes, iloc, inner.find((box) => box.type === 'idat') ?? null, count);
	const properties = heicProperties(bytes, inner, count);
	if (!items || !located || !properties) return null;

	const pictures = [...located]
		.filter(([id]) => HEIC_PICTURE_ITEMS.has(items.types.get(id) ?? ''))
		.flatMap(([, ranges]) => ranges);
	if (![...items.types.values()].includes('hvc1') || pictures.length === 0) return null;
	// A picture said to be anywhere else would bring back a box that is discarded below.
	const data = [...top, ...inner].filter(({ type }) => type === 'mdat' || type === 'idat');
	if (data.length > HEIC_MAX_DATA_BOXES) return null;
	const inData = ({ start, end }: Range) => data.some((box) => start >= box.body && end <= box.end);
	if (!pictures.every(inData)) return null;

	const out = bytes.slice();
	// The names of the items: nothing reads them to draw a picture.
	for (const { start, end } of items.names) out.fill(0, start, end);
	const discard = (box: Box) => {
		out.set(latin1('free'), box.start + 4);
		out.fill(0, box.body, box.end);
	};
	for (const { body, end } of data) out.fill(0, body, end);
	for (const box of top) if (!HEIC_BOXES.has(box.type)) discard(box);
	for (const box of inner) if (!HEIC_META_BOXES.has(box.type)) discard(box);
	for (const box of properties) if (!HEIC_PROPERTIES.has(box.type)) discard(box);
	// Every byte of data is gone by now: the pictures alone are put back.
	for (const { start, end } of pictures) out.set(bytes.subarray(start, end), start);
	return out;
}

/** The properties shared by the items, wherever they are said to be. */
function heicProperties(bytes: Bytes, meta: Box[], count: Count): Box[] | null {
	const found: Box[] = [];
	for (const holder of meta.filter((box) => box.type === 'iprp')) {
		for (const box of boxesIn(bytes, holder.body, holder.end, count) ?? [null]) {
			if (!box || (box.type !== 'ipco' && box.type !== 'ipma')) return null;
			const inside = box.type === 'ipco' ? boxesIn(bytes, box.body, box.end, count) : [];
			if (!inside) return null;
			found.push(...inside);
		}
	}
	return found;
}

function itemTypes(
	bytes: Bytes,
	iinf: Box,
	count: Count
): { types: Map<number, string>; names: Range[] } | null {
	const view = viewOf(bytes);
	const entries = boxesIn(
		bytes,
		iinf.body + (view.getUint8(iinf.body) === 0 ? 6 : 8),
		iinf.end,
		count
	);
	if (!entries) return null;
	const types = new Map<number, string>();
	const names: Range[] = [];
	for (const entry of entries) {
		const version = view.getUint8(entry.body);
		if (entry.type !== 'infe' || (version !== 2 && version !== 3)) return null;
		const wide = version === 3;
		const id = wide ? view.getUint32(entry.body + 4) : view.getUint16(entry.body + 4);
		const at = entry.body + (wide ? 10 : 8);
		if (at + 4 > entry.end || types.has(id)) return null;
		types.set(id, text(bytes, at, at + 4));
		names.push({ start: at + 4, end: entry.end });
	}
	return { types, names };
}

function readUint(view: DataView, at: number, size: number): number {
	if (size === 0) return 0;
	if (size === 4) return view.getUint32(at);
	if (size === 8) return view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4);
	throw new RangeError('field size');
}

/**
 * Where each item's bytes are. Together they may not be longer than the file: overlapping places
 * would have a small file copied over itself for minutes.
 */
function itemRanges(
	bytes: Bytes,
	iloc: Box,
	idat: Box | null,
	count: Count
): Map<number, Range[]> | null {
	const view = viewOf(bytes);
	const version = view.getUint8(iloc.body);
	if (version > 2) return null;
	let at = iloc.body + 4;
	const sizes = view.getUint16(at);
	at += 2;
	const offsetSize = sizes >> 12;
	const lengthSize = (sizes >> 8) & 15;
	const baseSize = (sizes >> 4) & 15;
	const indexSize = version === 0 ? 0 : sizes & 15;
	const idSize = version === 2 ? 4 : 2;
	const readId = () => {
		const value = idSize === 4 ? view.getUint32(at) : view.getUint16(at);
		at += idSize;
		return value;
	};
	const items = new Map<number, Range[]>();
	let claimed = 0;
	const total = readId();
	for (let index = 0; index < total; index += 1) {
		count();
		const id = readId();
		let method = 0;
		if (version > 0) {
			method = view.getUint16(at) & 15;
			at += 2;
		}
		// Data in another file, or built from another item: not something a camera writes.
		if (method > 1 || (method === 1 && !idat) || view.getUint16(at) !== 0) return null;
		at += 2;
		const base = readUint(view, at, baseSize);
		at += baseSize;
		const extents = view.getUint16(at);
		at += 2;
		const ranges: Range[] = [];
		for (let extent = 0; extent < extents; extent += 1) {
			count();
			at += indexSize;
			const offset = readUint(view, at, offsetSize);
			at += offsetSize;
			const length = readUint(view, at, lengthSize);
			at += lengthSize;
			const start = base + offset + (method === 1 ? idat!.body : 0);
			// A zero length means « the whole source », which would claim the metadata as picture.
			if (length === 0 || start + length > (method === 1 ? idat!.end : bytes.length)) return null;
			claimed += length;
			if (claimed > bytes.length) return null;
			ranges.push({ start, end: start + length });
		}
		if (at > iloc.end || items.has(id)) return null;
		items.set(id, ranges);
	}
	return items;
}

// ── The name ──────────────────────────────────────────────────────────────────────────────────

const MAX_BASE_LENGTH = 100;
/** Read before anything else: a form can carry a name of megabytes, and normalising is not linear. */
const MAX_RAW_LENGTH = 1000;

/**
 * The name shown and offered at download: the member's own, without a path, a control or
 * direction-changing character, or anything a file system refuses. The extension is written from
 * the CONTENT, so a file can never be saved under a name its bytes contradict. It is never a path:
 * the stored file is named at random.
 */
export function receiptFileName(raw: string, format: ReceiptFormat): string {
	const last = raw.slice(-MAX_RAW_LENGTH).split(/[/\\]/).at(-1) ?? '';
	const base = last
		.toWellFormed()
		.replace(/\p{C}/gu, '')
		.normalize('NFC')
		.replace(/[<>:"|?*]/g, '-')
		.replace(/\s+/g, ' ')
		.replace(/\.(?:jpe?g|png|webp|hei[cf]|pdf)$/i, '')
		.replace(/^[. ]+/, '');
	let bounded = '';
	for (const char of base) {
		if (bounded.length + char.length > MAX_BASE_LENGTH) break;
		bounded += char;
	}
	return `${bounded.replace(/[. ]+$/, '') || 'receipt'}.${RECEIPT_FORMATS[format].extension}`;
}
