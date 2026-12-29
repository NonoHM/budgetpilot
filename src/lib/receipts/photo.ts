import { detectReceiptFormat, RECEIPT_FORMATS } from '$lib/domain/receipts/file';
import { MAX_RECEIPT_BYTES } from '$lib/domain/receipts/limits';
import { PHOTO_TARGETS, type PhotoTarget } from '$lib/domain/receipts/photoFormats';

/**
 * Photos encoded again in the member's BROWSER (#1848), which decodes them anyway to show them: the
 * server holds no image decoder (`domain/receipts/file.ts`).
 *
 * What a browser answers is read, never assumed: asked for a format it does not encode it answers a
 * PNG without an error, and a protection against tracking answers noise in place of the picture.
 */

/** Measured on 12-megapixel tickets: small and pale print stays sharp, for about half the weight. */
const QUALITY: Record<PhotoTarget, number> = { webp: 0.8, jpeg: 0.85 };

/** What Safari on a phone can draw at once: a larger photo is exported smaller. */
const MAX_PIXELS = 16_777_216;
/**
 * A copy that takes the place of the photo is never smaller. Up to a 24-megapixel phone photo it is
 * tried, and a browser that cannot draw it fails the comparison; above, the memory could close the
 * page.
 */
const MAX_REPLACED_PIXELS = 25_000_000;

/** A photo this light has been through a messaging app already; the gain is not worth a loss. */
const LIGHT_ENOUGH = 500_000;
/** The part of the original above which it is kept. */
const WORTH_IT = 0.8;

/** The file to send in place of a photo, or the very file it was given when nothing is gained. */
export async function lighterPhoto(file: File): Promise<File> {
	if (file.size <= LIGHT_ENOUGH || file.size > MAX_RECEIPT_BYTES) return file;
	// A file moved or deleted since it was chosen: sending it is what says so, with its name.
	const buffer = await file.arrayBuffer().catch(() => null);
	const bytes = new Uint8Array(buffer ?? 0);
	const format = detectReceiptFormat(bytes);
	// HEIC and WebP are light already: encoded again, they would only lose.
	if (format !== 'jpeg' && format !== 'png') return file;
	if (pixelsOf(bytes, format) > MAX_REPLACED_PIXELS) return file;
	const able = await photoTargets();
	const target = able.includes('webp') ? 'webp' : able[0];
	if (!target) return file;
	const redrawn = await redrawPhoto(file, target, true);
	return redrawn && redrawn.size <= file.size * WORTH_IT ? new File([redrawn], file.name) : file;
}

/** The formats this browser encodes truthfully. */
export async function photoTargets(): Promise<PhotoTarget[]> {
	try {
		const { canvas, ink } = canvasOf(32, 32);
		drawKnown(ink, 0, 32, 32);
		const able = await Promise.all(
			PHOTO_TARGETS.map((target) => encode(canvas, target, canvas, 32))
		);
		return PHOTO_TARGETS.filter((_, index) => able[index]);
	} catch {
		return [];
	}
}

/** Read in the file before anything is decoded. Infinity when it does not say. */
function pixelsOf(bytes: Uint8Array<ArrayBuffer>, format: 'jpeg' | 'png'): number {
	const view = new DataView(bytes.buffer);
	if (format === 'png') return view.getUint32(16) * view.getUint32(20);
	for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff;) {
		const marker = bytes[at + 1];
		// A frame header: C0 to CF, less the three of that range that are tables.
		if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
			return view.getUint16(at + 5) * view.getUint16(at + 7);
		at += marker === 0xff ? 1 : 2 + view.getUint16(at + 2);
	}
	return Infinity;
}

/**
 * Null when this browser cannot read the photo or cannot give it back in that format.
 *
 * `replaces`: the original is thrown away for the copy. It then keeps every pixel, is compared
 * closely enough to miss a line of print, and is refused where something was transparent: pale ink
 * would vanish into the white put behind it.
 */
export async function redrawPhoto(
	photo: Blob,
	target: PhotoTarget,
	replaces = false
): Promise<Blob | null> {
	let image: ImageBitmap | undefined;
	let canvas: HTMLCanvasElement | undefined;
	try {
		image = await createImageBitmap(photo);
		if (replaces && !isOpaque(image)) return null;
		const fit = replaces ? 1 : Math.min(1, Math.sqrt(MAX_PIXELS / (image.width * image.height)));
		const drawn = canvasOf(
			Math.max(1, Math.floor(image.width * fit)),
			Math.max(1, Math.floor(image.height * fit))
		);
		canvas = drawn.canvas;
		drawn.ink.drawImage(image, 0, 0, canvas.width, canvas.height);
		return await encode(canvas, target, image, replaces ? 256 : 32);
	} catch {
		return null;
	} finally {
		image?.close();
		// A phone gives the memory back only once the canvas is empty.
		if (canvas) canvas.width = canvas.height = 0;
	}
}

function canvasOf(width: number, height: number) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ink = canvas.getContext('2d');
	if (!ink) throw new Error('no canvas');
	ink.imageSmoothingQuality = 'high';
	// Neither format is asked to keep what is transparent, and JPEG would show it black.
	ink.fillStyle = '#fff';
	ink.fillRect(0, 0, width, height);
	return { canvas, ink };
}

function isOpaque(image: ImageBitmap): boolean {
	const { ink } = canvasOf(256, 256);
	ink.clearRect(0, 0, 256, 256);
	ink.drawImage(image, 0, 0, 256, 256);
	return ink.getImageData(0, 0, 256, 256).data.every((value, at) => at % 4 < 3 || value === 255);
}

/** `source` is what the canvas was drawn from; `points`, how closely the copy is compared to it. */
async function encode(
	canvas: HTMLCanvasElement,
	target: PhotoTarget,
	source: CanvasImageSource,
	points: number
): Promise<Blob | null> {
	const { mediaType } = RECEIPT_FORMATS[target];
	const encoded = await new Promise<Blob | null>((done) =>
		canvas.toBlob(done, mediaType, QUALITY[target])
	);
	if (encoded?.type !== mediaType) return null;
	const back = await createImageBitmap(encoded);
	try {
		return showsTheSame(source, back, points) ? encoded : null;
	} finally {
		back.close();
	}
}

/** How far apart two readings of one point may be, out of 255: the coding, and the shrinking. */
const TOLERANCE = 24;

/**
 * The copy is opened again and compared, both shrunk to `points` a side. Under them, a row drawn here says whether this browser reads a canvas truthfully:
 * one that answers white for everything would find any two pictures alike.
 */
function showsTheSame(source: CanvasImageSource, copy: CanvasImageSource, points: number): boolean {
	const [before, after] = [source, copy].map((picture) => {
		const { ink } = canvasOf(points, points + 1);
		ink.drawImage(picture, 0, 0, points, points);
		drawKnown(ink, points, points, 1);
		return ink.getImageData(0, 0, points, points + 1).data;
	});
	const alike = (one: number, other: number) => Math.abs(one - other) <= TOLERANCE;
	const known = points * points * 4;
	for (let x = 0; x < points; x += 1)
		if (!alike(after[known + x * 4], x < points / 2 ? 0 : 255)) return false;
	return before.every((value, index) => alike(value, after[index]));
}

/** Left half black, right half white. */
function drawKnown(ink: CanvasRenderingContext2D, y: number, width: number, height: number) {
	ink.fillStyle = '#000';
	ink.fillRect(0, y, width / 2, height);
	ink.fillStyle = '#fff';
	ink.fillRect(width / 2, y, width / 2, height);
}
