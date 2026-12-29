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

/** What Safari on a phone can draw at once. A 12-megapixel photo keeps every pixel. */
const MAX_PIXELS = 16_777_216;

/** A photo this light has been through a messaging app already; the gain is not worth a loss. */
const LIGHT_ENOUGH = 500_000;
/** The part of the original above which it is kept. */
const WORTH_IT = 0.8;

/** The file to send in place of a photo, or the very file it was given when nothing is gained. */
export async function lighterPhoto(file: File): Promise<File> {
	if (file.size <= LIGHT_ENOUGH || file.size > MAX_RECEIPT_BYTES) return file;
	const format = detectReceiptFormat(new Uint8Array(await file.slice(0, 256).arrayBuffer()));
	if (!format || format === 'pdf' || format === 'webp') return file;
	const redrawn = (await redrawPhoto(file, 'webp')) ?? (await redrawPhoto(file, 'jpeg'));
	return redrawn && redrawn.size <= file.size * WORTH_IT ? new File([redrawn], file.name) : file;
}

/** The formats this browser encodes truthfully. */
export async function photoTargets(): Promise<PhotoTarget[]> {
	const sample = canvasOf(SAMPLE, SAMPLE);
	drawKnown(sample.ink, 0, SAMPLE);
	const able = await Promise.all(PHOTO_TARGETS.map((target) => encode(sample.canvas, target)));
	return PHOTO_TARGETS.filter((_, index) => able[index]);
}

/** Null when this browser cannot read the photo or cannot give it back in that format. */
export async function redrawPhoto(photo: Blob, target: PhotoTarget): Promise<Blob | null> {
	let image: ImageBitmap | undefined;
	let canvas: HTMLCanvasElement | undefined;
	try {
		image = await createImageBitmap(photo);
		const fit = Math.min(1, Math.sqrt(MAX_PIXELS / (image.width * image.height)));
		const drawn = canvasOf(
			Math.max(1, Math.floor(image.width * fit)),
			Math.max(1, Math.floor(image.height * fit))
		);
		canvas = drawn.canvas;
		drawn.ink.drawImage(image, 0, 0, canvas.width, canvas.height);
		return await encode(canvas, target, image);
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

/** `source` is what the canvas was drawn from, or the canvas itself. */
async function encode(
	canvas: HTMLCanvasElement,
	target: PhotoTarget,
	source: CanvasImageSource = canvas
): Promise<Blob | null> {
	const { mediaType } = RECEIPT_FORMATS[target];
	const encoded = await new Promise<Blob | null>((done) =>
		canvas.toBlob(done, mediaType, QUALITY[target])
	);
	if (encoded?.type !== mediaType) return null;
	const back = await createImageBitmap(encoded);
	try {
		return showsTheSame(source, back) ? encoded : null;
	} finally {
		back.close();
	}
}

const SAMPLE = 32;
/** How far apart two readings of one point may be, out of 255: the coding, and the shrinking. */
const TOLERANCE = 24;

/**
 * The original is about to be thrown away, so the copy is opened again and compared, both shrunk to
 * a few points. Under them, a row drawn here says whether this browser reads a canvas truthfully:
 * one that answers white for everything would find any two pictures alike.
 */
function showsTheSame(source: CanvasImageSource, copy: CanvasImageSource): boolean {
	const [before, after] = [source, copy].map((picture) => {
		const { ink } = canvasOf(SAMPLE, SAMPLE + 1);
		ink.drawImage(picture, 0, 0, SAMPLE, SAMPLE);
		drawKnown(ink, SAMPLE, 1);
		return ink.getImageData(0, 0, SAMPLE, SAMPLE + 1).data;
	});
	const alike = (one: number, other: number) => Math.abs(one - other) <= TOLERANCE;
	const known = SAMPLE * SAMPLE * 4;
	for (let x = 0; x < SAMPLE; x += 1)
		if (!alike(after[known + x * 4], x < SAMPLE / 2 ? 0 : 255)) return false;
	return before.every((value, index) => alike(value, after[index]));
}

/** Left half black, right half white. */
function drawKnown(ink: CanvasRenderingContext2D, y: number, height: number) {
	ink.fillStyle = '#000';
	ink.fillRect(0, y, SAMPLE / 2, height);
	ink.fillStyle = '#fff';
	ink.fillRect(SAMPLE / 2, y, SAMPLE / 2, height);
}
