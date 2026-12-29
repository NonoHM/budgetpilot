import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { png, pngChunk } from '$lib/testing/png';
import { MAX_LOGO_BYTES, MAX_LOGO_PIXELS } from '$lib/pdf/style';
import { cleanLogo, logoSize } from './logo';

/** What a second header says, which is the one pdfkit believes. */
const HUGE = png({ width: 20_000, height: 20_000, pixels: new Uint8Array(1) }).slice(16, 29);
/** pdfkit's reader steps 13 bytes past a header, whatever length it announces: this hides there. */
const HIDDEN = Buffer.concat([
	new Uint8Array(4),
	pngChunk('IDAT', deflateSync(new Uint8Array(1_000_000))),
	pngChunk('IEND', new Uint8Array())
]);

describe('cleanLogo', () => {
	it('keeps a picture as it is, with or without transparency, and gives its size', () => {
		for (const color of [
			[1, 2, 3],
			[1, 2, 3, 128]
		]) {
			const given = png({ width: 30, height: 12, color });
			expect(cleanLogo(given)).toEqual(given);
			expect(logoSize(given)).toEqual({ width: 30, height: 12 });
		}
	});

	it('drops what is not the picture', () => {
		const author = png({ extra: [['tEXt', Buffer.from('Author\0Someone')]] });
		expect(cleanLogo(author)).toEqual(png());
		// Color chunks included: a palette would turn a picture that has none into another one.
		const palette = png({ color: [1, 2, 3], extra: [['PLTE', Uint8Array.of(9, 9, 9)]] });
		expect(cleanLogo(palette)).toEqual(png({ color: [1, 2, 3] }));
	});

	// pdfkit would inflate these at each export with no bound.
	it.each([
		['pixels past the size it announces', png({ pixels: new Uint8Array(60_000_000) })],
		['fewer pixels than it announces', png({ pixels: new Uint8Array(3) })],
		['too wide', png({ width: MAX_LOGO_PIXELS.width + 1, height: 1 })],
		['too tall', png({ width: 1, height: MAX_LOGO_PIXELS.height + 1 })],
		['no width', png({ width: 0 })],
		['interlaced', png({ header: { interlace: 1 } })],
		['16 bits a channel', png({ header: { depth: 16 } })],
		['a palette', png({ header: { type: 3 } })],
		['cut', png().slice(0, 40)],
		['a second header', png({ extra: [['IHDR', HUGE]] })],
		['chunks hidden in a longer header', png({ headerTail: [HIDDEN] })],
		[
			'a row filter that does not exist',
			png({ width: 1, height: 1, pixels: Uint8Array.of(5, 1, 2, 3, 4) })
		],
		['empty', new Uint8Array()],
		['an SVG', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')],
		['too heavy', png({ extra: [['tEXt', new Uint8Array(MAX_LOGO_BYTES)]] })]
	])('refuses a file with %s', (_, given) => {
		expect(cleanLogo(given)).toBeNull();
	});
});
