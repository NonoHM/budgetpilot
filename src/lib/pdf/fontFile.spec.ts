import { readFileSync } from 'node:fs';
import { create, type Font } from 'fontkit';
import { describe, expect, it } from 'vitest';
import {
	charactersOfDrawn,
	DRAWN_EM,
	MAX_OUTLINES,
	NEEDED,
	packDrawnFont,
	readDrawnFont,
	writeTrueType,
	type DrawnFont
} from './drawnFont';
import { fontFromFiles, outlinesOf } from './fontFile';

const fileOf = (path: string) => new File([readFileSync(path)], path);
const PRINT = 'src/lib/pdf/fonts';
const WEB = 'src/lib/assets/fonts';
async function drawnOf(...paths: string[]): Promise<DrawnFont> {
	const given = await fontFromFiles(paths.map(fileOf));
	const font = typeof given === 'string' ? null : readDrawnFont(given);
	if (!font) throw new Error(`refused: ${String(given)}`);
	return font;
}
const written = (font: DrawnFont, weight: 'regular' | 'bold') =>
	create(writeTrueType(font, weight)) as Font;
const areaOf = (font: Font, letter: string) => {
	const { minX, minY, maxX, maxY } = font.glyphForCodePoint(letter.codePointAt(0)!).bbox;
	return [minX, minY, maxX, maxY].map((at) => at / font.unitsPerEm);
};

describe('a font brought by a member', () => {
	it('is written again with the same letters, at the same place and the same width', async () => {
		const path = `${PRINT}/serif-text.ttf`;
		const [before, after] = [
			create(readFileSync(path)) as Font,
			written(await drawnOf(path), 'regular')
		];
		expect(after.unitsPerEm).toBe(DRAWN_EM);
		for (const letter of 'AgéŒ€8,') {
			const [a, b] = [before, after].map((font) => areaOf(font, letter));
			a.forEach((at, index) => expect(b[index]).toBeCloseTo(at, 2));
			const [wide, wideAfter] = [before, after].map(
				(font) => font.glyphForCodePoint(letter.codePointAt(0)!).advanceWidth / font.unitsPerEm
			);
			expect(wideAfter).toBeCloseTo(wide, 2);
		}
	});

	it('gives two weights from a variable file, and from two files in any order', async () => {
		const variable = await drawnOf(`${WEB}/stack-sans-text.woff2`);
		const pair = await drawnOf(`${PRINT}/mono-strong.ttf`, `${PRINT}/mono-text.ttf`);
		for (const font of [variable, pair]) {
			const [thin, thick] = (['regular', 'bold'] as const).map(
				(weight) => areaOf(written(font, weight), 'l')[2] - areaOf(written(font, weight), 'l')[0]
			);
			expect(thick).toBeGreaterThan(thin);
		}
		expect((await drawnOf(`${PRINT}/geist-text.ttf`)).bold).toBeNull();
	});

	it('takes the upright regular and the bold out of a whole family, in any order', async () => {
		const family = ['Light', 'Bold', 'Italic', 'Regular', 'BoldItalic'].map((style) => {
			const file = readFileSync(
				`${PRINT}/geist-${style.startsWith('Bold') ? 'strong' : 'text'}.ttf`
			);
			const weight = { Light: 300, Regular: 400, Italic: 400 }[style] ?? 700;
			file.writeUInt16BE(weight, tableAt(file, 'OS/2') + 4);
			// A width that tells which file was taken.
			if (style === 'Italic' || style === 'BoldItalic')
				file.writeInt32BE(-12 * 65_536, tableAt(file, 'post') + 4);
			const ascent = { Light: 901, Regular: 902 }[style] ?? 903;
			file.writeInt16BE(ascent, tableAt(file, 'hhea') + 4);
			file.writeInt16BE(ascent, tableAt(file, 'OS/2') + 68);
			return new File([file], style);
		});
		const bold = await drawnOf(`${PRINT}/geist-strong.ttf`);
		for (const files of [family, family.toReversed()]) {
			const font = readDrawnFont((await fontFromFiles(files)) as Uint8Array)!;
			expect(font.ascent).toBe(Math.round((902 * DRAWN_EM) / 1000));
			expect(font.bold).toEqual(bold.regular);
		}
		expect(await drawnOf(`${PRINT}/geist-text.ttf`, `${PRINT}/geist-text.ttf`)).toMatchObject({
			bold: null
		});
	});

	it('has figures of one width, and the spaces of a French amount', async () => {
		const { regular } = await drawnOf(`${WEB}/bricolage-grotesque.woff2`);
		const widths = regular.filter(({ code }) => code >= 48 && code <= 57).map(({ width }) => width);
		expect(new Set(widths).size).toBe(1);
		expect(regular.filter(({ code }) => code === 0xa0 || code === 0x202f)).toHaveLength(2);
	});

	it('says why a file is refused', async () => {
		expect(await fontFromFiles([new File(['no'], 'x.ttf')])).toBe('unreadable');
		const locked = readFileSync(`${PRINT}/geist-text.ttf`);
		locked.writeUInt16BE(2, tableAt(locked, 'OS/2') + 8);
		expect(await fontFromFiles([new File([locked], 'x.ttf')])).toBe('protected');
	});
});

it('turns the curves of an OTF into those of a TrueType file, on the same line', () => {
	// A quarter of a circle: every point of it is as far from the centre.
	const round = 552;
	const [outline] = outlinesOf(
		[
			{ command: 'moveTo', args: [1000, 0] },
			{ command: 'bezierCurveTo', args: [1000, round, round, 1000, 0, 1000] },
			{ command: 'lineTo', args: [0, 0] },
			{ command: 'closePath', args: [] }
		],
		1
	);
	const points = Array.from({ length: outline.length / 3 }, (_, i) =>
		outline.slice(3 * i, 3 * i + 3)
	);
	expect(points.at(-1)).toEqual([0, 0, 1]);
	const curve = points.slice(0, -1);
	for (let at = 0; at + 2 < curve.length; at += 2) {
		const [a, b, c] = curve.slice(at, at + 3);
		expect([a[2], b[2], c[2]]).toEqual([1, 0, 1]);
		const middle = [0, 1].map((axis) => (a[axis] + 2 * b[axis] + c[axis]) / 4);
		for (const point of [a, middle, c])
			expect(Math.abs(Math.hypot(...point) - 1000)).toBeLessThan(3);
	}
});

function tableAt(font: Buffer, tag: string): number {
	for (let at = 12; ; at += 16)
		if (font.toString('latin1', at, at + 4) === tag) return font.readUInt32BE(at + 8);
}

describe('readDrawnFont', () => {
	const square = [0, 0, 1, 0, 900, 1, 900, 900, 1];
	const font: DrawnFont = {
		ascent: 1800,
		descent: 500,
		regular: NEEDED.map((code) => ({ code, width: 1000, outlines: [square] })),
		bold: null
	};
	const refused = (over: Partial<DrawnFont>) => readDrawnFont(packDrawnFont({ ...font, ...over }));
	const first = (over: object) => ({
		regular: [{ ...font.regular[0], ...over }, ...font.regular.slice(1)]
	});

	it('gives back what was packed', () => {
		expect(readDrawnFont(packDrawnFont(font))).toEqual(font);
		const bold = font.regular.slice(0, -1).concat({ code: 0x20ac, width: 1, outlines: [] });
		expect(readDrawnFont(packDrawnFont({ ...font, bold }))).toBeNull();
		const wider = [...font.regular, { code: 0x20ac, width: 1, outlines: [] }].sort(
			(a, b) => a.code - b.code
		);
		const both = readDrawnFont(packDrawnFont({ ...font, bold: wider }))!;
		expect(charactersOfDrawn(both).has(0x20ac)).toBe(false);
	});

	it.each<[string, Partial<DrawnFont>]>([
		['a line taller than a page can take', { ascent: 30_000 }],
		['a line of no height', { ascent: 0 }],
		['a letter that is missing', { regular: font.regular.slice(1) }],
		['a letter given twice', { regular: [font.regular[0], ...font.regular] }],
		['a width past its bound', first({ width: 4001 })],
		['a point past its bound', first({ outlines: [[0, 0, 1, 6001, 0, 1]] })],
		['a point that is neither on nor off', first({ outlines: [[0, 0, 1, 1, 1, 2]] })],
		[
			'a character of too many outlines',
			first({ outlines: new Array(MAX_OUTLINES + 1).fill([0, 0, 1, 0, 9, 1]) })
		],
		['an outline of one point', first({ outlines: [[0, 0, 1]] })],
		['half a character', { regular: [...font.regular, { code: 0xd800, width: 1, outlines: [] }] }]
	])('refuses %s', (_name, over) => {
		expect(refused(over)).toBeNull();
	});

	it('refuses a file cut short, one with more after it, and one of another kind', () => {
		const packed = packDrawnFont(font);
		const cuts = [0, 1, 2, 7, 8, packed.length - 2].map((end) => packed.slice(0, end));
		const more = new Uint8Array(packed.length + 2);
		more.set(packed);
		const real = new Uint8Array(readFileSync(`${PRINT}/geist-text.ttf`));
		expect([...cuts, more, real].map(readDrawnFont)).toEqual(new Array(8).fill(null));
	});
});
