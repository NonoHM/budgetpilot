/**
 * Files built byte by byte, so a test can plant a location and look for it afterwards. The planted
 * text stands where a phone writes GPS coordinates, and is searched for as bytes.
 */
export const PLANTED = 'GPS-48.8584-2.2945';

const encoder = new TextEncoder();
export const ascii = (text: string) => encoder.encode(text);

export function join(...parts: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> {
	const arrays = parts.map((part) => (part instanceof Uint8Array ? part : Uint8Array.from(part)));
	const out = new Uint8Array(arrays.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of arrays) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

const u16 = (value: number) => [(value >> 8) & 255, value & 255];
const u32 = (value: number) => [...u16(value >>> 16), ...u16(value & 0xffff)];
const u32le = (value: number) => u32(value).reverse();

/** A big-endian TIFF block holding one orientation, then the planted text. */
export const exifTiff = (orientation: number) =>
	join(ascii('MM'), [0, 42], u32(8), u16(1), u16(0x0112), u16(3), u32(1), u16(orientation), [0, 0], u32(0), ascii(PLANTED)); // prettier-ignore

const segment = (marker: number, body: Uint8Array) =>
	join([0xff, marker], u16(body.length + 2), body);

export function jpeg({ orientation = 6, trailer = true, eoi = true } = {}) {
	return join(
		[0xff, 0xd8],
		// A thumbnail of seven by one pixels, which is all the planted text needs.
		segment(0xe0, join(ascii('JFIF\0'), [1, 2, 0, 0, 72, 0, 72, 7, 1], ascii(PLANTED))),
		segment(0xe1, join(ascii('Exif\0\0'), exifTiff(orientation))),
		segment(0xe1, ascii(`http://ns.adobe.com/xap/1.0/\0<x>${PLANTED}</x>`)),
		segment(0xe2, join(ascii('ICC_PROFILE\0'), [1, 1], ascii('colours'))),
		segment(0xe2, ascii(`MPF\0${PLANTED}`)),
		segment(0xed, ascii(`Photoshop 3.0\0${PLANTED}`)),
		segment(0xee, join(ascii('Adobe'), [0, 100, 0, 0, 0, 0, 1])),
		segment(0xfe, ascii(PLANTED)),
		segment(0xc0, Uint8Array.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0])),
		segment(0xda, Uint8Array.from([1, 1, 0, 0, 63, 0])),
		// Entropy-coded data: a stuffed FF and a restart marker, neither of which ends the scan.
		[0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56],
		eoi ? [0xff, 0xd9] : [],
		trailer ? ascii(`motion-photo ${PLANTED}`) : []
	);
}

/** PDFs that differ from one another: a transaction takes the same file once. */
export const pdfNumber = (n: number) => join(pdf(), ascii(`% ${n}\n%%EOF\n`));

const pngChunk = (type: string, body: Uint8Array) =>
	join(u32(body.length), ascii(type), body, [1, 2, 3, 4]);

export const png = ({ extra = 'zzZz' } = {}) =>
	join(
		[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
		pngChunk('IHDR', Uint8Array.from([...u32(1), ...u32(1), 8, 2, 0, 0, 0])),
		pngChunk('gAMA', Uint8Array.from(u32(45455))),
		pngChunk('eXIf', exifTiff(1)),
		pngChunk('tEXt', ascii(`Comment\0${PLANTED}`)),
		pngChunk('iTXt', ascii(PLANTED)),
		pngChunk(extra, ascii(PLANTED)),
		pngChunk('IDAT', Uint8Array.from([9, 9, 9])),
		pngChunk('IEND', new Uint8Array()),
		ascii(PLANTED)
	);

export const riffChunk = (type: string, body: Uint8Array) =>
	join(ascii(type), u32le(body.length), body, body.length % 2 ? [0] : []);

export function webp({ animated = false, frame }: { animated?: boolean; frame?: Uint8Array } = {}) {
	const body = join(
		ascii('WEBP'),
		// Flags: ICC 0x20, EXIF 0x08, XMP 0x04.
		riffChunk('VP8X', Uint8Array.from([0x2c, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
		riffChunk('ICCP', ascii('colours')),
		...(animated ? [] : [riffChunk('VP8L', Uint8Array.from([0x2f, 0, 0, 0, 0]))]),
		// An animation's frame is a container too, after sixteen bytes of its own.
		...(frame ? [riffChunk('ANMF', frame)] : []),
		riffChunk('ANMF', join(new Uint8Array(16), riffChunk('VP8L', Uint8Array.from([0x2f, 1, 1, 1, 1])), riffChunk('EXIF', ascii(PLANTED)))), // prettier-ignore
		riffChunk('EXIF', exifTiff(1)),
		riffChunk('XMP ', ascii(PLANTED)),
		riffChunk('zzzz', ascii(PLANTED))
	);
	return join(ascii('RIFF'), u32le(body.length), body, ascii(PLANTED));
}

const box = (type: string, ...body: (Uint8Array | number[])[]) => {
	const payload = join(...body);
	return join(u32(payload.length + 8), ascii(type), payload);
};

/** The picture's own bytes, which must come through untouched. */
export const HEIC_PICTURE = 'hevc-picture-bytes';

type HeicOptions = {
	brand?: string;
	itemType?: string;
	/** The location block sits in the `meta` box itself (`idat`) instead of the data box. */
	idat?: boolean;
	/** Changes where the item list says each item is, from [offset, length]. */
	locate?: (places: number[][]) => number[][];
	/** How many times the picture's one location is listed. */
	repeat?: number;
	/** Empty data boxes after the real one. */
	emptyData?: number;
};

export function heic({
	brand = 'heic',
	itemType = 'Exif',
	idat = false,
	locate,
	repeat = 1,
	emptyData = 0
}: HeicOptions = {}) {
	const items: [string, Uint8Array][] = [
		['hvc1', ascii(HEIC_PICTURE)],
		[itemType, join(u32(0), exifTiff(1))],
		['mime', ascii(`<x>${PLANTED}</x>`)]
	];
	const inIdat = (index: number) => idat && index === 1;
	const ftyp = box('ftyp', ascii(brand), u32(0), ascii('mif1'), ascii(brand));
	const stray = ascii(PLANTED);
	const infe = items.map(
		([type], index) =>
		box('infe', [2, 0, 0, 0], u16(index + 1), u16(0), ascii(type), ascii(type === 'mime' ? `${PLANTED}\0application/rdf+xml\0` : `${PLANTED}\0`)) // prettier-ignore
	);
	const metaWith = (places: number[][]) =>
		box(
			'meta',
			[0, 0, 0, 0],
			box('iinf', [0, 0, 0, 0], u16(items.length), ...infe),
			box('iloc', [1, 0, 0, 0], [0x44, 0x00], u16(items.length), ...places.map(([offset, length], index) => join(u16(index + 1), u16(inIdat(index) ? 1 : 0), u16(0), u16(index === 0 ? repeat : 1), ...Array.from({ length: index === 0 ? repeat : 1 }, () => join(u32(offset), u32(length)))))), // prettier-ignore
			// Around the items: a text box, a user property, an item's name and bytes nothing claims.
			box('xml ', [0, 0, 0, 0], stray),
			box('uuid', stray),
			box('iprp', box('ipco', box('ispe', u32(0), u32(1), u32(1)), box('udes', stray))),
			...(idat ? [box('idat', items[1][1], stray)] : [])
		);
	// The data box holds text no item names, before the picture and after it.
	let at = ftyp.length + metaWith(items.map(() => [0, 0])).length + 8 + stray.length;
	const stored = items.filter((_, index) => !inIdat(index));
	const places = items.map(([, bytes], index) => {
		if (inIdat(index)) return [0, bytes.length];
		const offset = at;
		at += bytes.length;
		return [offset, bytes.length];
	});
	return join(
		ftyp,
		metaWith(locate ? locate(places) : places),
		box('mdat', stray, ...stored.map(([, bytes]) => bytes), stray),
		...Array.from({ length: emptyData }, () => box('mdat')),
		box('uuid', ascii(PLANTED)),
		box('moov', ascii(PLANTED))
	);
}

export const pdf = () => ascii('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

export const contains = (bytes: Uint8Array, text: string) =>
	new TextDecoder('latin1').decode(bytes).includes(text);
