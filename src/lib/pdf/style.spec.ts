import { describe, expect, it } from 'vitest';
import { PLAIN_HEAD_HEIGHT, RELIEF } from './motif';
import {
	DEFAULT_PDF_STYLE,
	headColors,
	MAX_PDF_FOOTER,
	MAX_PDF_TITLE,
	mix,
	PDF_ACCENTS,
	PDF_LOGO_SIZES,
	placeLogo,
	readPdfStyle,
	storedPdfStyle
} from './style';

describe('readPdfStyle', () => {
	it('reads what is offered, any colour, and nothing more', () => {
		expect(readPdfStyle({ ...DEFAULT_PDF_STYLE, accent: '#FF00AA', id: 'x' })).toEqual({
			...DEFAULT_PDF_STYLE,
			accent: '#ff00aa'
		});
	});

	it.each([
		{ face: 'comic' },
		{ titleFace: null },
		{ ground: 'toString' },
		{ motif: '' },
		{ logo: 'http://example.test/x.png' },
		{ logoSize: 'huge' },
		{ logoPlate: 1 },
		{ accent: 'red' },
		{ accent: '#fff' },
		{ accent: '#a3e635\n/' },
		{ accent: null },
		{ title: 'x'.repeat(MAX_PDF_TITLE + 1) },
		{ footer: 'x'.repeat(MAX_PDF_FOOTER + 1) },
		{ footer: ['a'] },
		{ totals: 'on' },
		{ categories: undefined }
	])('refuses %o', (over) => {
		expect(readPdfStyle({ ...DEFAULT_PDF_STYLE, ...over })).toBeNull();
	});

	it.each([null, 'ink', 3])('refuses %o in place of a look', (given) => {
		expect(readPdfStyle(given)).toBeNull();
	});

	it('gives an option it is not told its default: a backup of before that option', () => {
		const { bars: _, title: __, ...before } = { ...DEFAULT_PDF_STYLE, face: 'mono' as const };
		expect(readPdfStyle(before)).toEqual({ ...DEFAULT_PDF_STYLE, face: 'mono' });
	});

	it('keeps a text of one’s own on one line, without what cannot be seen', () => {
		const given = { title: '  Mes\r\ncomptes\u202e \u0000 ', footer: 'SCI\u2028des Lilas' };
		expect(readPdfStyle(given)).toMatchObject({ title: 'Mes comptes', footer: 'SCI des Lilas' });
	});

	it('offers the default colour first', () => {
		expect(PDF_ACCENTS[0]).toBe(DEFAULT_PDF_STYLE.accent);
	});
});

describe('storedPdfStyle', () => {
	it('keeps every option it knows when another one is from another version', () => {
		const stored = { ...DEFAULT_PDF_STYLE, face: 'handwritten', ground: 'paper', stamp: true };
		expect(storedPdfStyle(JSON.stringify(stored))).toEqual({
			...DEFAULT_PDF_STYLE,
			ground: 'paper'
		});
	});

	it.each(['', 'null', '[]', '"ink"', '{"__proto__":{"face":"mono"}}'])(
		'gives the default look for %s',
		(json) => expect(storedPdfStyle(json)).toEqual(DEFAULT_PDF_STYLE)
	);
});

/** WCAG 2.2, written apart from the code under test. */
function contrastRatio(a: string, b: string): number {
	const [low, high] = [a, b]
		.map((color) =>
			[0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
				const part = parseInt(color.slice(1 + 2 * index, 3 + 2 * index), 16) / 255;
				return sum + weight * (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
			}, 0)
		)
		.sort((x, y) => x - y);
	return (high + 0.05) / (low + 0.05);
}

describe('headColors', () => {
	it('keeps every text of the head readable on any colour', () => {
		const steps = ['00', '33', '66', '77', '99', 'cc', 'ff'];
		const colors = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)));
		const worst = Math.min(
			...colors.flatMap((accent) => {
				const { ground, ink, muted } = headColors('accent', accent);
				return [contrastRatio(ground, ink), contrastRatio(ground, muted)];
			})
		);
		expect(worst).toBeGreaterThanOrEqual(4.5);
	});

	it('mixes two colours', () => {
		expect(mix('#ffffff', '#000000', 0.2)).toBe('#cccccc');
		expect(mix('#0a0b0c', '#ffffff', 0)).toBe('#0a0b0c');
	});
});

describe('placeLogo', () => {
	it.each(PDF_LOGO_SIZES)('never lets a %s logo reach the title or the drawing', (logoSize) => {
		for (const [width, height] of [
			[1008, 10],
			[10, 1008],
			[500, 500]
		])
			for (const ground of ['ink', 'paper', 'accent'] as const) {
				const { logo, plate, titleTop } = placeLogo(
					{ ground, logoSize, logoPlate: true },
					{ width, height, ours: false }
				);
				const low = plate ?? logo!;
				expect(low.y + low.height).toBeLessThan(titleTop);
				expect(low.x + low.width).toBeLessThan(306);
				expect(titleTop).toBeLessThan(PLAIN_HEAD_HEIGHT);
			}
	});

	it('gives our own logo a plate on a colour alone, and leaves white paper bare', () => {
		const plated = (ground: 'ink' | 'paper' | 'accent', ours: boolean) =>
			placeLogo({ ground, logoSize: 'medium', logoPlate: true }, { width: 9, height: 3, ours })
				.plate !== null;
		expect((['ink', 'paper', 'accent'] as const).map((one) => plated(one, true))).toEqual([
			false,
			false,
			true
		]);
		expect((['ink', 'paper', 'accent'] as const).map((one) => plated(one, false))).toEqual([
			true,
			false,
			true
		]);
	});
});

it('draws a relief whose lines never cross', () => {
	const lines = RELIEF.map((d) =>
		d
			.slice(1)
			.split('L')
			.map((at) => Number(at.split(' ')[1]))
	);
	const gaps = lines.slice(1).flatMap((line, index) => line.map((y, at) => y - lines[index][at]));
	expect(Math.min(...gaps)).toBeGreaterThan(1.5);
});
