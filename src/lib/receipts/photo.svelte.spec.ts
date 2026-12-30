import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanReceipt, detectReceiptFormat } from '$lib/domain/receipts/file';
import { lighterPhoto, photoTargets, redrawPhoto } from './photo';

/** The photos the browser itself encodes and reads back (#1848). */

type Draw = (ink: CanvasRenderingContext2D, width: number, height: number) => void;
/** Paper, print and grain: flat colours would weigh nothing in any format. */
const ticket: Draw = (ink, width, height) => {
	const grain = ink.createImageData(width, height);
	let seed = 7;
	for (let at = 0; at < grain.data.length; at += 4) {
		seed = (seed * 16807) % 2147483647;
		grain.data.fill(214 + (seed % 36), at, at + 3);
		grain.data[at + 3] = 255;
	}
	ink.putImageData(grain, 0, 0);
	ink.fillStyle = '#222';
	ink.font = '24px monospace';
	for (let y = 40; y < height; y += 40) ink.fillText('ARTICLE DEMO 12,50', 20, y);
	ink.fillRect(0, 0, width / 2, height / 4);
};
async function picture(type: string, width: number, height: number, quality = 1, draw = ticket) {
	const canvas = Object.assign(document.createElement('canvas'), { width, height });
	draw(canvas.getContext('2d')!, width, height);
	const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), type, quality));
	return new File([blob], 'ticket.jpg', { type });
}
function canvasFill(canvas: HTMLCanvasElement) {
	const ink = canvas.getContext('2d')!;
	ink.fillStyle = '#fff';
	ink.fillRect(0, 0, canvas.width, canvas.height);
}
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const formatOf = async (blob: Blob) => detectReceiptFormat(await bytesOf(blob));
async function sizeOf(blob: Blob) {
	const { width, height } = await createImageBitmap(blob);
	return [width, height];
}
/** The colour at a point given in fractions of the picture. */
async function colourAt(blob: Blob, x: number, y: number) {
	const image = await createImageBitmap(blob);
	const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }); // prettier-ignore
	const ink = canvas.getContext('2d')!;
	ink.drawImage(image, 0, 0);
	return [...ink.getImageData(image.width * x, image.height * y, 1, 1).data];
}

const toBlob = HTMLCanvasElement.prototype.toBlob;
const getImageData = CanvasRenderingContext2D.prototype.getImageData;
/** A browser that encodes only some formats answers a PNG for the others, without an error. */
const encodingOnly = (...types: string[]) =>
	vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done, type = '', quality) {
		toBlob.call(this, done, types.includes(type) ? type : 'image/png', quality);
	}); // prettier-ignore

afterEach(() => vi.restoreAllMocks());

describe('lighterPhoto', () => {
	it('is a WebP of the same size in pixels, clearly lighter, that the server accepts', async () => {
		const photo = await picture('image/jpeg', 1500, 1000);
		expect(photo.size).toBeGreaterThan(500_000);
		const lighter = await lighterPhoto(photo);
		expect(await formatOf(lighter)).toBe('webp');
		expect(lighter.size).toBeLessThan(photo.size * 0.8);
		expect(await sizeOf(lighter)).toEqual([1500, 1000]);
		expect(cleanReceipt(await bytesOf(lighter), 'webp')).not.toBeNull();
	});

	it('is a JPEG where the browser encodes no WebP', async () => {
		encodingOnly('image/jpeg');
		const lighter = await lighterPhoto(await picture('image/png', 1000, 1000));
		expect(await formatOf(lighter)).toBe('jpeg');
	});

	it('turns the photo upright, since its Exif is gone', async () => {
		const photo = await bytesOf(await picture('image/jpeg', 1500, 1000));
		// Exif orientation 6: shown turned a quarter clockwise.
		const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]; // prettier-ignore
		const turned = new File([photo.slice(0, 2), Uint8Array.from(exif), photo.slice(2)], 'a.jpg');
		const lighter = await lighterPhoto(turned);
		expect(lighter).not.toBe(turned);
		expect(await sizeOf(lighter)).toEqual([1000, 1500]);
		// The dark corner of the drawing, top left, is now top right.
		expect((await colourAt(lighter, 0.95, 0.1))[0]).toBeLessThan(60);
		expect((await colourAt(lighter, 0.05, 0.1))[0]).toBeGreaterThan(200);
	});

	it('puts white behind what was transparent', async () => {
		const photo = await picture('image/png', 1200, 1200, 1, (ink, width, height) => {
			ticket(ink, width, height);
			ink.clearRect(0, height / 2, width, height / 2);
		});
		const redrawn = await redrawPhoto(photo, 'jpeg');
		expect(Math.min(...(await colourAt(redrawn!, 0.5, 0.75)))).toBeGreaterThan(250);
	});

	it('keeps every pixel of a 24-megapixel photo it replaces', async () => {
		const lighter = await lighterPhoto(await picture('image/jpeg', 6000, 4000, 0.95));
		expect(await formatOf(lighter)).toBe('webp');
		expect(await sizeOf(lighter)).toEqual([6000, 4000]);
		// 12 to 16 s on a GitHub runner (#1871): the claim is the size, not the speed.
	}, 60_000);

	it('keeps under the number of pixels a phone can draw', async () => {
		const plain: Draw = (ink, width, height) => {
			ink.fillStyle = '#ddd';
			ink.fillRect(0, 0, width, height);
		};
		const redrawn = await redrawPhoto(await picture('image/jpeg', 6000, 4000, 0.5, plain), 'webp');
		const [width, height] = await sizeOf(redrawn!);
		expect(width * height).toBeLessThanOrEqual(16_777_216);
		expect(width * height).toBeGreaterThan(16_700_000);
		expect(width / height).toBeCloseTo(1.5, 2);
	});

	describe('keeps the very file it was given', () => {
		it.each([
			['a photo already light', () => picture('image/jpeg', 200, 200)],
			['a WebP', () => picture('image/webp', 1500, 1500)],
			['one that would hardly be lighter', () => picture('image/jpeg', 2600, 2600, 0.8)],
			['a PDF', async () => new File(['%PDF-1.7', new Uint8Array(600_000)], 'a.pdf')],
			['what no browser reads', async () => new File([Uint8Array.of(0xff, 0xd8, 0xff), new Uint8Array(600_000)], 'a.jpg')], // prettier-ignore
			['what is too large for the server', async () => new File([await picture('image/jpeg', 1500, 1000), new Uint8Array(20_000_000)], 'a.jpg')] // prettier-ignore
		])('%s', async (_, make) => {
			const file = await make();
			expect(await lighterPhoto(file)).toBe(file);
		});

		it('when a copy would have to be smaller', async () => {
			const file = await picture('image/jpeg', 6000, 4400, 0.9);
			expect(file.size).toBeLessThan(20_000_000);
			expect(await lighterPhoto(file)).toBe(file);
		});

		it('when pale print is on a transparent page', async () => {
			const file = await picture('image/png', 1200, 1200, 1, (ink, width, height) => {
				ticket(ink, width, height);
				ink.clearRect(0, height / 2, width, height / 2);
				ink.fillStyle = '#fff';
				ink.fillText('ARTICLE DEMO 12,50', 20, height * 0.75);
			});
			expect(await lighterPhoto(file)).toBe(file);
		});

		it('when a blank page comes back for a few lines of print', async () => {
			const paper: Draw = (ink, width, height) => {
				ticket(ink, width, height);
				const page = ink.getImageData(0, 0, width, height);
				page.data.forEach((value, at) => (page.data[at] = at % 4 < 3 ? 246 + (value % 10) : 255));
				ink.putImageData(page, 0, 0);
				ink.fillStyle = '#333';
				ink.font = '28px monospace';
				for (let y = 300; y < height; y += 500) ink.fillText('TOTAL 12,50', 200, y);
			};
			const file = await picture('image/jpeg', 2400, 3200, 1, paper);
			expect(file.size).toBeGreaterThan(500_000);
			expect(await lighterPhoto(file)).not.toBe(file);
			// The small sample that says which formats are encoded stays truthful.
			vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, ...asked) {
				if (this.width > 32) canvasFill(this);
				toBlob.apply(this, asked);
			}); // prettier-ignore
			expect(await lighterPhoto(file)).toBe(file);
		});

		it('when it can no longer be read', async () => {
			const file = await picture('image/jpeg', 1500, 1000);
			vi.spyOn(Blob.prototype, 'arrayBuffer').mockRejectedValue(new DOMException('gone'));
			expect(await lighterPhoto(file)).toBe(file);
		});

		it('when the browser encodes nothing', async () => {
			const file = await picture('image/jpeg', 1500, 1000);
			vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(null));
			expect(await lighterPhoto(file)).toBe(file);
		});

		it('when a protection against tracking answers noise for what was drawn', async () => {
			const file = await picture('image/jpeg', 1500, 1000);
			const noise = await picture('image/webp', 300, 200, 0.9, (ink, width, height) => {
				ink.fillStyle = '#0a5';
				ink.fillRect(0, 0, width, height);
			});
			// Firefox alters both ways of reading a canvas; either alone has to be enough.
			vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(noise));
			expect(await lighterPhoto(file)).toBe(file);
			vi.restoreAllMocks();

			vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData').mockImplementation(function (this: CanvasRenderingContext2D, ...box) {
				const read = getImageData.apply(this, box);
				read.data.fill(255);
				return read;
			}); // prettier-ignore
			expect(await lighterPhoto(file)).toBe(file);
		});
	});
});

describe('photoTargets', () => {
	it('names what this browser really encodes', async () => {
		expect(await photoTargets()).toEqual(['jpeg', 'webp']);
		encodingOnly('image/jpeg');
		expect(await photoTargets()).toEqual(['jpeg']);
	});
});
