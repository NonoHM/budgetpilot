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
		segment(0xe0, join(ascii('JFIF\0'), [1, 2, 0, 0, 72, 0, 72, 0, 0])),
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

const pngChunk = (type: string, body: Uint8Array) =>
	join(u32(body.length), ascii(type), body, [1, 2, 3, 4]);

export const png = () =>
	join(
		[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
		pngChunk('IHDR', Uint8Array.from([...u32(1), ...u32(1), 8, 2, 0, 0, 0])),
		pngChunk('gAMA', Uint8Array.from(u32(45455))),
		pngChunk('eXIf', exifTiff(1)),
		pngChunk('tEXt', ascii(`Comment\0${PLANTED}`)),
		pngChunk('iTXt', ascii(PLANTED)),
		pngChunk('zzZz', ascii(PLANTED)),
		pngChunk('IDAT', Uint8Array.from([9, 9, 9])),
		pngChunk('IEND', new Uint8Array()),
		ascii(PLANTED)
	);

const riffChunk = (type: string, body: Uint8Array) =>
	join(ascii(type), u32le(body.length), body, body.length % 2 ? [0] : []);

export function webp() {
	const body = join(
		ascii('WEBP'),
		// Flags: ICC 0x20, EXIF 0x08, XMP 0x04.
		riffChunk('VP8X', Uint8Array.from([0x2c, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
		riffChunk('ICCP', ascii('colours')),
		riffChunk('VP8L', Uint8Array.from([0x2f, 0, 0, 0, 0])),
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

export function heic({ brand = 'heic', itemType = 'Exif' } = {}) {
	const items: [string, Uint8Array][] = [
		['hvc1', ascii(HEIC_PICTURE)],
		[itemType, join(u32(0), exifTiff(1))],
		['mime', ascii(`<x>${PLANTED}</x>`)]
	];
	const ftyp = box('ftyp', ascii(brand), u32(0), ascii('mif1'), ascii(brand));
	const infe = items.map(
		([type], index) =>
		box('infe', [2, 0, 0, 0], u16(index + 1), u16(0), ascii(type), ascii(type === 'mime' ? '\0application/rdf+xml\0' : '\0')) // prettier-ignore
	);
	const metaWith = (offsets: number[]) =>
		box(
			'meta',
			[0, 0, 0, 0],
			box('iinf', [0, 0, 0, 0], u16(items.length), ...infe),
			box('iloc', [0, 0, 0, 0], [0x44, 0x00], u16(items.length), ...items.map(([, bytes], index) => join(u16(index + 1), u16(0), u16(1), u32(offsets[index]), u32(bytes.length)))) // prettier-ignore
		);
	const start = ftyp.length + metaWith([0, 0, 0]).length + 8;
	let at = start;
	const offsets = items.map(([, bytes]) => {
		const offset = at;
		at += bytes.length;
		return offset;
	});
	return join(
		ftyp,
		metaWith(offsets),
		// The last text is in the data box and no item names it.
		box('mdat', ...items.map(([, bytes]) => bytes), ascii(PLANTED)),
		box('uuid', ascii(PLANTED)),
		box('moov', ascii(PLANTED))
	);
}

export const pdf = () => ascii('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

export const contains = (bytes: Uint8Array, text: string) =>
	new TextDecoder('latin1').decode(bytes).includes(text);
