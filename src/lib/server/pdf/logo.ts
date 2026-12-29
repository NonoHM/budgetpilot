import { crc32, inflateSync } from 'node:zlib';
import { cleanReceipt, detectReceiptFormat } from '$lib/domain/receipts/file';
import { MAX_LOGO_BYTES, MAX_LOGO_PIXELS } from '$lib/pdf/style';

const HEADER = 16;
const HEADER_LENGTH = 13;
/** Colour type → channels: only what a browser's canvas writes, 8 bits a channel, not interlaced. */
const CHANNELS: Record<number, number> = { 2: 3, 6: 4 };
/** The last of the five ways a row can be coded. */
const MAX_FILTER = 4;

/**
 * A logo as it may enter a PDF, or null. pdfkit inflates the pixels at each export with no bound of
 * its own, so they are inflated here first, up to the exact size the header announces: 500 KB can
 * otherwise hold 500 MB (ASVS v5.0.0-5.2.6).
 *
 * The file is written again from what was checked, one header, one block of pixels: pdfkit reads a
 * second header, or one of another length, differently from any check made on the file received.
 */
export function cleanLogo(given: Uint8Array): Uint8Array<ArrayBuffer> | null {
	if (given.length > MAX_LOGO_BYTES || detectReceiptFormat(given) !== 'png') return null;
	const bytes = cleanReceipt(given, 'png');
	const parts = bytes && readChunks(bytes);
	if (!bytes || !parts) return null;
	const { width, height } = logoSize(bytes);
	const channels = CHANNELS[bytes[HEADER + 9]];
	const plain = bytes[HEADER + 8] === 8 && bytes[HEADER + 12] === 0;
	if (!channels || !plain) return null;
	if (!width || !height) return null;
	if (width > MAX_LOGO_PIXELS.width || height > MAX_LOGO_PIXELS.height) return null;

	const row = width * channels + 1;
	try {
		const pixels = inflateSync(parts.pixels, { maxOutputLength: row * height });
		if (pixels.length !== row * height) return null;
		for (let at = 0; at < pixels.length; at += row) if (pixels[at] > MAX_FILTER) return null;
	} catch {
		return null;
	}
	return new Uint8Array(
		Buffer.concat([
			bytes.subarray(0, 8),
			chunk('IHDR', parts.header),
			chunk('IDAT', parts.pixels),
			chunk('IEND', new Uint8Array())
		])
	);
}

/** Null unless there is one header, first, of the one length it can have. */
function readChunks(png: Uint8Array): { header: Uint8Array; pixels: Buffer } | null {
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	const headers: Uint8Array[] = [];
	const pixels: Uint8Array[] = [];
	for (let at = 8; at + 12 <= png.length; at += 12 + view.getUint32(at)) {
		const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
		const data = png.subarray(at + 8, at + 8 + view.getUint32(at));
		if (type === 'IHDR') headers.push(data);
		if (type === 'IDAT') pixels.push(data);
	}
	const [header] = headers;
	if (headers.length !== 1 || header.length !== HEADER_LENGTH) return null;
	return { header, pixels: Buffer.concat(pixels) };
}

function chunk(type: string, data: Uint8Array): Buffer {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	const ends = Buffer.alloc(8);
	ends.writeUInt32BE(data.length, 0);
	ends.writeUInt32BE(crc32(body), 4);
	return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
}

export function logoSize(png: Uint8Array): { width: number; height: number } {
	const view = new DataView(png.buffer, png.byteOffset);
	return { width: view.getUint32(HEADER), height: view.getUint32(HEADER + 4) };
}
