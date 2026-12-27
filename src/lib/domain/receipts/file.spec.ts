import { describe, expect, it } from 'vitest';
import {
	RECEIPT_FORMATS,
	cleanReceipt,
	detectReceiptFormat,
	receiptFileName,
	type ReceiptFormat
} from './file';
import * as f from './fixtures.testing';

const SAMPLES: Record<ReceiptFormat, () => Uint8Array> = {
	jpeg: f.jpeg,
	png: f.png,
	webp: f.webp,
	heic: f.heic,
	pdf: f.pdf
};
const IMAGES = ['jpeg', 'png', 'webp', 'heic'] as const;

describe('detectReceiptFormat', () => {
	it.each(Object.entries(SAMPLES))('reads %s from its bytes', (format, sample) => {
		expect(detectReceiptFormat(sample())).toBe(format);
	});

	it.each([
		['a page', f.ascii('<!doctype html><script>alert(1)</script>')],
		['an SVG', f.ascii('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
		['a GIF', f.ascii('GIF89a')],
		['an archive', f.ascii('PK\x03\x04')],
		['an AVIF, the same container as HEIC', f.heic({ brand: 'avif' })],
		['a sound file, the same container as WebP', f.ascii('RIFF\x10\0\0\0WAVEfmt ')],
		['a PDF header that is not first', f.join(f.ascii('<html>'), f.pdf())],
		['nothing', new Uint8Array()]
	])('refuses %s', (_name, bytes) => {
		expect(detectReceiptFormat(bytes)).toBeNull();
	});
});

describe('cleanReceipt', () => {
	it.each(IMAGES)('the %s sample carries the planted location to begin with', (format) => {
		expect(f.contains(SAMPLES[format](), f.PLANTED)).toBe(true);
	});

	it.each(IMAGES)('removes every planted location from a %s', (format) => {
		const cleaned = cleanReceipt(SAMPLES[format](), format);
		expect(cleaned).not.toBeNull();
		expect(f.contains(cleaned!, f.PLANTED)).toBe(false);
		expect(detectReceiptFormat(cleaned!)).toBe(format);
	});

	// A backup brings the stored bytes back through the same door.
	it.each(Object.keys(SAMPLES) as ReceiptFormat[])(
		'cleaning a clean %s changes nothing',
		(format) => {
			const once = cleanReceipt(SAMPLES[format](), format)!;
			expect(cleanReceipt(once, format)).toEqual(once);
		}
	);

	it('keeps the picture data of a JPEG, its colours and its orientation', () => {
		const cleaned = cleanReceipt(f.jpeg({ orientation: 6 }), 'jpeg')!;
		expect(f.contains(cleaned, 'ICC_PROFILE')).toBe(true);
		expect(f.contains(cleaned, 'Adobe')).toBe(true);
		expect([...cleaned.slice(-9)]).toEqual([0x12, 0xff, 0, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9]);
		const exif = new TextDecoder('latin1').decode(cleaned).indexOf('Exif\0\0');
		expect(exif).toBeGreaterThan(0);
		// Tag 0x0112, type SHORT, count 1, value 6.
		expect([...cleaned.slice(exif + 16, exif + 26)]).toEqual([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]);
	});

	it('writes no Exif block for a picture that is already upright', () => {
		expect(f.contains(cleanReceipt(f.jpeg({ orientation: 1 }), 'jpeg')!, 'Exif')).toBe(false);
	});

	it('closes a JPEG whose end marker is missing', () => {
		const cleaned = cleanReceipt(f.jpeg({ eoi: false, trailer: false }), 'jpeg')!;
		expect([...cleaned.slice(-2)]).toEqual([0xff, 0xd9]);
	});

	it('keeps the pixels and gamma of a PNG', () => {
		const cleaned = cleanReceipt(f.png(), 'png')!;
		for (const kept of ['IHDR', 'gAMA', 'IDAT', 'IEND'])
			expect(f.contains(cleaned, kept)).toBe(true);
	});

	it('says in a WebP header that no metadata follows, and states its new length', () => {
		const cleaned = cleanReceipt(f.webp(), 'webp')!;
		expect(cleaned[20]).toBe(0x20);
		expect(new DataView(cleaned.buffer).getUint32(4, true)).toBe(cleaned.length - 8);
	});

	it('takes an animation, whose pictures are all inside its frames', () => {
		expect(cleanReceipt(f.webp({ animated: true }), 'webp')).not.toBeNull();
	});

	it('refuses a HEIC picture said to be outside the data, where a text box could come back', () => {
		const file = f.heic({ locate: ([, ...rest]) => [[120, 8], ...rest] });
		expect(cleanReceipt(file, 'heic')).toBeNull();
	});

	it('keeps every offset of a HEIC and the picture it points at', () => {
		const before = f.heic();
		const cleaned = cleanReceipt(before, 'heic')!;
		expect(cleaned.length).toBe(before.length);
		expect(f.contains(cleaned, f.HEIC_PICTURE)).toBe(true);
	});

	it('blanks a HEIC item of a type it does not know', () => {
		const cleaned = cleanReceipt(f.heic({ itemType: 'zzzz' }), 'heic')!;
		expect(f.contains(cleaned, f.PLANTED)).toBe(false);
	});

	it('blanks a HEIC location kept in the item box itself', () => {
		const before = f.heic({ idat: true });
		const cleaned = cleanReceipt(before, 'heic')!;
		expect(f.contains(cleaned, f.PLANTED)).toBe(false);
		expect(f.contains(cleaned, f.HEIC_PICTURE)).toBe(true);
	});

	it('keeps a HEIC picture whole when a metadata item claims the same bytes', () => {
		const cleaned = cleanReceipt(
			f.heic({ locate: ([picture, , ...rest]) => [picture, picture, ...rest] }),
			'heic'
		)!;
		expect(f.contains(cleaned, f.HEIC_PICTURE)).toBe(true);
	});

	it('refuses a HEIC picture of no stated length, which would claim the metadata too', () => {
		const file = f.heic({ locate: ([[at], ...rest]) => [[at, 0], ...rest] });
		expect(cleanReceipt(file, 'heic')).toBeNull();
	});

	it('refuses a HEIC that asks for the same bytes over and over, before copying them', () => {
		expect(cleanReceipt(f.heic({ repeat: 2 }), 'heic')).not.toBeNull();
		expect(cleanReceipt(f.heic({ repeat: 200 }), 'heic')).toBeNull();
	});

	it('refuses a HEIC cut into more data boxes than a camera writes', () => {
		expect(cleanReceipt(f.heic({ emptyData: 1 }), 'heic')).not.toBeNull();
		expect(cleanReceipt(f.heic({ emptyData: 100 }), 'heic')).toBeNull();
	});

	it('refuses a WebP frame inside a frame, and one too short to be a frame', () => {
		const inner = f.riffChunk('ANMF', f.join(new Uint8Array(16), f.riffChunk('VP8L', new Uint8Array(6)))); // prettier-ignore
		expect(cleanReceipt(f.webp({ frame: f.join(new Uint8Array(16), inner) }), 'webp')).toBeNull();
		expect(cleanReceipt(f.webp({ frame: new Uint8Array(8) }), 'webp')).toBeNull();
	});

	it('refuses a PNG that needs a part this version does not know', () => {
		expect(cleanReceipt(f.png({ extra: 'zzZz' }), 'png')).not.toBeNull();
		expect(cleanReceipt(f.png({ extra: 'ZzZz' }), 'png')).toBeNull();
	});

	it('leaves the caller’s own bytes alone', () => {
		const original = f.heic();
		const copy = original.slice();
		cleanReceipt(original, 'heic');
		expect(original).toEqual(copy);
	});

	it.each(IMAGES)('refuses a %s cut anywhere before its picture ends', (format) => {
		const whole = SAMPLES[format]();
		const pictureEnd = { jpeg: 200, png: 100, webp: 60, heic: 200 }[format];
		for (let length = 0; length < pictureEnd; length += 1) {
			const cleaned = cleanReceipt(whole.slice(0, length), format);
			expect(cleaned, `cut at ${length}`).toBeNull();
		}
	});

	it('never throws on damaged bytes', () => {
		// Deterministic: a multiplicative step, no Math.random.
		let seed = 1;
		const next = () => (seed = (seed * 48271) % 2147483647);
		let kept = 0;
		for (const format of IMAGES) {
			for (let round = 0; round < 3000; round += 1) {
				const bytes = SAMPLES[format]().slice();
				for (let hit = 0; hit < 3; hit += 1) bytes[next() % bytes.length] = next() % 256;
				if (cleanReceipt(bytes, format)) kept += 1;
			}
		}
		expect(kept).toBeGreaterThan(100);
	});

	it('refuses a PDF with no end', () => {
		expect(cleanReceipt(f.ascii('%PDF-1.7\nhalf a file'), 'pdf')).toBeNull();
	});
});

/** Valid files of each container, with `count` empty parts more. */
const STUFFED: Record<(typeof IMAGES)[number], (count: number) => Uint8Array> = {
	jpeg: (count) => stuffed(f.jpeg(), 2, [0xff, 0xdb, 0, 2], count),
	// After the header, which has to come first.
	png: (count) => stuffed(f.png(), 33, [0, 0, 0, 0, ...f.ascii('tEXt'), 0, 0, 0, 0], count),
	webp: (count) => {
		const file = stuffed(f.webp(), 12, [...f.ascii('zzzz'), 0, 0, 0, 0], count);
		const size = new DataView(file.buffer);
		size.setUint32(4, size.getUint32(4, true) + 8 * count, true);
		return file;
	},
	heic: (count) => stuffed(f.heic(), f.heic().length, [0, 0, 0, 8, ...f.ascii('free')], count)
};
function stuffed(file: Uint8Array, at: number, part: number[], count: number) {
	const parts = new Uint8Array(part.length * count);
	for (let index = 0; index < count; index += 1) parts.set(part, index * part.length);
	return f.join(file.subarray(0, at), parts, file.subarray(at));
}

describe('a file cut into countless parts', () => {
	it.each(IMAGES)(
		'keeps a %s of a thousand parts, and refuses one of thirty thousand',
		(format) => {
			const answers = [1000, 30_000].map((count) => cleanReceipt(STUFFED[format](count), format));
			expect(answers.map((answer) => answer !== null)).toEqual([true, false]);
		}
	);

	it('counts the parts of a WebP frame with the others', () => {
		const parts = stuffed(new Uint8Array(16), 16, [...f.ascii('VP8L'), 0, 0, 0, 0], 12_000);
		const frame = f.riffChunk('ANMF', parts);
		const answers = [1, 2].map((count) => {
			const file = f.join(f.webp().subarray(0, 12), ...Array.from({ length: count }, () => frame));
			new DataView(file.buffer).setUint32(4, file.length - 8, true);
			return cleanReceipt(file, 'webp');
		});
		expect(answers.map((answer) => answer !== null)).toEqual([true, false]);
	});
});

describe('receiptFileName', () => {
	// Putting accents in order costs the square of their number: 100,000 pairs took 36 seconds.
	it('is quick on a name made of accents alone', () => {
		const accents = '\u0301'.repeat(50_000) + '\u0316'.repeat(50_000);
		const started = performance.now();
		const name = receiptFileName(`a${accents}.pdf`, 'pdf');
		expect(performance.now() - started).toBeLessThan(200);
		expect(name.endsWith('.pdf')).toBe(true);
	});

	it.each([
		['Facture 03.pdf', 'pdf', 'Facture 03.pdf'],
		['IMG_1.HEIC', 'heic', 'IMG_1.heic'],
		['photo.jpeg', 'jpeg', 'photo.jpg'],
		// The name follows the content, never the other way round.
		['saved-from-web.jpg', 'webp', 'saved-from-web.webp'],
		['invoice.pdf.exe', 'pdf', 'invoice.pdf.exe.pdf'],
		// A date or a domain is part of the name, not an extension.
		['Facture EDF 12.03.2026.pdf', 'pdf', 'Facture EDF 12.03.2026.pdf'],
		['Image 2026-12-27 at 10.15.30.jpeg', 'jpeg', 'Image 2026-12-27 at 10.15.30.jpg'],
		['amazon.fr.pdf', 'pdf', 'amazon.fr.pdf'],
		['../../etc/passwd', 'png', 'passwd.png'],
		['C:\\scans\\ticket.png', 'png', 'ticket.png'],
		['a"b\r\nSet-Cookie: x.png', 'png', 'a-bSet-Cookie- x.png'],
		['ticket\u202Egnp.pdf', 'pdf', 'ticketgnp.pdf'],
		['reçu été.jpg', 'jpeg', 'reçu été.jpg'],
		// An accent held apart by an invisible character joins its letter once.
		['e\u200B\u0301.pdf', 'pdf', '\u00E9.pdf'],
		['...', 'pdf', 'receipt.pdf'],
		['', 'pdf', 'receipt.pdf']
	] as const)('%j as %s is stored as %j', (raw, format, expected) => {
		expect(receiptFileName(raw, format)).toBe(expected);
		// A restore names it again.
		expect(receiptFileName(expected, format)).toBe(expected);
	});

	it('bounds a long name and keeps its extension', () => {
		const name = receiptFileName(`${'😀'.repeat(400)}.pdf`, 'pdf');
		expect(name.endsWith('.pdf')).toBe(true);
		expect(name.length).toBeLessThanOrEqual(191);
		expect(name.isWellFormed()).toBe(true);
		const cut = receiptFileName(`${'a'.repeat(99)}. b.pdf`, 'pdf');
		expect([cut, receiptFileName(cut, 'pdf')]).toEqual([`${'a'.repeat(99)}.pdf`, cut]);
	});
});

it('every format names a type a browser never runs', () => {
	expect(Object.values(RECEIPT_FORMATS).map((format) => format.mediaType)).toEqual([
		'image/jpeg',
		'image/png',
		'image/webp',
		'image/heic',
		'application/pdf'
	]);
});
