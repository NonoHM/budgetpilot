import { describe, expect, it } from 'vitest';
import { png } from '$lib/testing/png';
import { MAX_LOGO_BYTES, MAX_LOGO_PIXELS } from '$lib/pdf/style';
import { cleanLogo, logoSize } from './logo';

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
		['empty', new Uint8Array()],
		['an SVG', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')],
		['too heavy', png({ extra: [['tEXt', new Uint8Array(MAX_LOGO_BYTES)]] })]
	])('refuses a file with %s', (_, given) => {
		expect(cleanLogo(given)).toBeNull();
	});
});
