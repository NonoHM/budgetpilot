import { inflateSync } from 'node:zlib';
import { cleanReceipt, detectReceiptFormat } from '$lib/domain/receipts/file';
import { MAX_LOGO_BYTES, MAX_LOGO_PIXELS } from '$lib/pdf/style';

const HEADER = 16;
/** Colour type → channels: only what a browser's canvas writes, 8 bits a channel, not interlaced. */
const CHANNELS: Record<number, number> = { 2: 3, 6: 4 };

/**
 * A logo as it may enter a PDF, or null. pdfkit inflates the pixels at each export with no bound of
 * its own, so they are inflated here first, up to the exact size the header announces: 500 KB can
 * otherwise hold 500 MB (ASVS v5.0.0-5.2.6). Everything but the picture is dropped, as for a receipt.
 */
export function cleanLogo(given: Uint8Array): Uint8Array<ArrayBuffer> | null {
	if (given.length > MAX_LOGO_BYTES || detectReceiptFormat(given) !== 'png') return null;
	const cleaned = cleanReceipt(given, 'png');
	if (!cleaned || cleaned.length < HEADER + 13) return null;
	const bytes = new Uint8Array(cleaned);
	const view = new DataView(bytes.buffer);
	const { width, height } = logoSize(bytes);
	const channels = CHANNELS[bytes[HEADER + 9]];
	const plain = bytes[HEADER + 8] === 8 && bytes[HEADER + 12] === 0;
	if (!channels || !plain) return null;
	if (!width || !height) return null;
	if (width > MAX_LOGO_PIXELS.width || height > MAX_LOGO_PIXELS.height) return null;

	const parts: Uint8Array[] = [];
	for (let at = 8; at + 12 <= bytes.length; at += 12 + view.getUint32(at)) {
		if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === 'IDAT')
			parts.push(bytes.subarray(at + 8, at + 8 + view.getUint32(at)));
	}
	const size = (width * channels + 1) * height;
	try {
		const pixels = inflateSync(Buffer.concat(parts), { maxOutputLength: size });
		return pixels.length === size ? bytes : null;
	} catch {
		return null;
	}
}

export function logoSize(png: Uint8Array): { width: number; height: number } {
	const view = new DataView(png.buffer, png.byteOffset);
	return { width: view.getUint32(HEADER), height: view.getUint32(HEADER + 4) };
}
