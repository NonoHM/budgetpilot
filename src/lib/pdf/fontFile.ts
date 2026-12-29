import type { Font, PathCommand } from 'fontkit';
import {
	DRAWN_ASCENT,
	DRAWN_DESCENT,
	DRAWN_EM,
	MAX_DRAWN_REACH,
	MAX_DRAWN_WIDTH,
	NEEDED,
	packDrawnFont,
	readDrawnFont,
	type DrawnCharacter
} from './drawnFont';

const MAX_PICKED_BYTES = 10 * 1024 * 1024;
/** A whole family, both ways of leaning. */
const MAX_PICKED_FILES = 20;

/** Letters of Europe, Vietnam, Greek and Cyrillic, then punctuation, currencies and signs. */
const WIDE: readonly [number, number][] = [
	[0x20, 0x7e],
	[0xa0, 0x52f],
	[0x1e00, 0x1eff],
	[0x2010, 0x2027],
	[0x202f, 0x205e],
	[0x20a0, 0x20bf],
	[0x2100, 0x22ff]
];
/** For a font whose drawings are heavy: the languages of the app, and their neighbours. */
const NARROW: typeof WIDE = [
	[0x20, 0x7e],
	[0xa0, 0x17f],
	[0x2010, 0x2027],
	[0x202f, 0x203a],
	[0x20ac, 0x20ac],
	[0x2212, 0x2212]
];

export type FontRefusal = 'unreadable' | 'protected' | 'letters' | 'heavy';

/**
 * A font file, or those of a family, as the drawings the server takes: one regular, one bold. TTF,
 * OTF, WOFF or WOFF2, and a variable one gives both weights. Read here, in the browser of who picked
 * it, by the reader pdfkit uses; the server never opens it.
 */
export async function fontFromFiles(
	files: readonly File[]
): Promise<Uint8Array<ArrayBuffer> | FontRefusal> {
	if (files.length > MAX_PICKED_FILES || files.some(({ size }) => size > MAX_PICKED_BYTES))
		return 'heavy';
	try {
		const { create } = await import('fontkit');
		const fonts = await Promise.all(
			files.map(async (file) => {
				const read = create(new Uint8Array(await file.arrayBuffer()));
				return 'fonts' in read ? read.fonts[0] : read;
			})
		);
		const picked = weights(fonts);
		// The maker forbids embedding, and allows no other use (OpenType, OS/2, `fsType`).
		if (picked.some((font) => font && isLocked(font))) return 'protected';
		const [regular, bold] = picked;
		for (const ranges of [WIDE, NARROW]) {
			const drawings = [regular, bold].map((font) => font && draw(font, ranges));
			const drawn = drawings.filter((one) => one !== null);
			if (drawn.some((one) => NEEDED.some((code) => !one.some((it) => it.code === code))))
				return 'letters';
			const scale = DRAWN_EM / regular.unitsPerEm;
			const packed = packDrawnFont({
				ascent: clamp(regular.ascent * scale, DRAWN_ASCENT),
				descent: clamp(-regular.descent * scale, DRAWN_DESCENT),
				regular: drawn[0],
				bold: drawn[1] ?? null
			});
			// What the server would say of it, whichever limit it is over.
			if (readDrawnFont(packed)) return packed;
		}
		return 'heavy';
	} catch {
		return 'unreadable';
	}
}

const clamp = (value: number, { min, max }: { min: number; max: number }) =>
	Math.round(Math.max(min, Math.min(max, value)));

// A font without the table has said nothing: its type does not know there are some.
const tableOf = (font: Font) => font['OS/2'] as Font['OS/2'] | undefined;
const weightOf = (font: Font): number => tableOf(font)?.usWeightClass ?? 400;
function isLocked(font: Font): boolean {
	const said = tableOf(font)?.fsType;
	return Boolean(said?.noEmbedding && !said.viewOnly && !said.editable);
}

/** The regular and the bold among what was picked, upright when there is one. */
function weights(fonts: readonly Font[]): [Font, Font | null] {
	const upright = fonts.filter(({ italicAngle }) => !italicAngle);
	const family = upright.length ? upright : fonts;
	for (const font of family) {
		const axis = font.variationAxes.wght;
		if (!axis) continue;
		const [light, heavy] = [400, 700].map((weight) => clamp(weight, axis));
		const cut = (wght: number) => font.getVariation({ wght });
		return [cut(light), heavy === light ? null : cut(heavy)];
	}
	const nearest = (weight: number, among: readonly Font[]) =>
		among.toSorted((a, b) => Math.abs(weightOf(a) - weight) - Math.abs(weightOf(b) - weight))[0];
	const regular = nearest(400, family);
	const heavier = family.filter((font) => weightOf(font) > weightOf(regular));
	return [regular, nearest(700, heavier) ?? null];
}

function draw(font: Font, ranges: typeof WIDE): DrawnCharacter[] {
	const scale = DRAWN_EM / font.unitsPerEm;
	const drawn = new Map<number, DrawnCharacter>();
	// Figures of one width, so the amounts line up: the font's own when it has them.
	const figures = font.layout('0123456789', ['tnum']).glyphs;
	const codes = new Set(font.characterSet);
	for (const [first, last] of ranges)
		for (let code = first; code <= last; code++) {
			if (!codes.has(code)) continue;
			const figure = code >= 0x30 && code <= 0x39 ? figures[code - 0x30] : null;
			const glyph = figure ?? font.glyphForCodePoint(code);
			drawn.set(code, {
				code,
				width: clamp(glyph.advanceWidth * scale, { min: 0, max: MAX_DRAWN_WIDTH }),
				outlines: outlinesOf(glyph.path.commands, scale)
			});
		}
	const widest = Math.max(...figures.map((_, index) => drawn.get(0x30 + index)?.width ?? 0));
	for (let code = 0x30; code <= 0x39; code++) {
		const one = drawn.get(code);
		if (!one || one.width === widest) continue;
		const aside = Math.round((widest - one.width) / 2);
		const outlines = one.outlines.map((points) =>
			points.map((value, index) => (index % 3 ? value : value + aside))
		);
		drawn.set(code, { code, width: widest, outlines });
	}
	// The spaces French puts inside an amount: many fonts leave them to the program.
	const space = drawn.get(0x20);
	if (space)
		for (const code of [0xa0, 0x202f]) if (!drawn.has(code)) drawn.set(code, { ...space, code });
	return [...drawn.values()].sort((a, b) => a.code - b.code);
}

type Point = readonly [x: number, y: number];

/** With the curves of a TrueType file, of one control point: those of an OTF have two. */
export function outlinesOf(commands: readonly PathCommand[], scale: number): number[][] {
	const outlines: number[][] = [];
	let points: number[] = [];
	let from: Point = [0, 0];
	const limit = { min: -MAX_DRAWN_REACH, max: MAX_DRAWN_REACH };
	const add = ([x, y]: Point, on: 0 | 1) => points.push(clamp(x, limit), clamp(y, limit), on);
	const close = () => {
		// The way back to the first point is drawn anyway.
		const end = points.length - 3;
		if (end > 0 && [0, 1, 2].every((index) => points[index] === points[end + index]))
			points.length = end;
		if (points.length >= 6) outlines.push(points);
		points = [];
	};
	for (const { command, args } of commands) {
		const at = (index: number): Point => [args[index] * scale, args[index + 1] * scale];
		if (command === 'moveTo') {
			close();
			add((from = at(0)), 1);
		} else if (command === 'lineTo') add((from = at(0)), 1);
		else if (command === 'quadraticCurveTo') {
			add(at(0), 0);
			add((from = at(2)), 1);
		} else if (command === 'bezierCurveTo') {
			for (const [control, to] of quadratics(from, at(0), at(2), at(4))) {
				add(control, 0);
				add(to, 1);
			}
			from = at(4);
		}
	}
	close();
	return outlines;
}

/** One curve of two control points as several of one, within a unit of it. */
function quadratics(a: Point, b: Point, c: Point, d: Point): [control: Point, to: Point][] {
	const bend = Math.hypot(...axes((i) => d[i] - 3 * c[i] + 3 * b[i] - a[i]));
	const parts = Math.max(1, Math.min(8, Math.ceil(Math.cbrt((Math.sqrt(3) / 36) * bend))));
	const point = (t: number) =>
		axes(
			(i) =>
				(1 - t) ** 3 * a[i] +
				3 * (1 - t) ** 2 * t * b[i] +
				3 * (1 - t) * t ** 2 * c[i] +
				t ** 3 * d[i]
		);
	const slope = (t: number) =>
		axes(
			(i) =>
				3 *
				((1 - t) ** 2 * (b[i] - a[i]) + 2 * (1 - t) * t * (c[i] - b[i]) + t ** 2 * (d[i] - c[i]))
		);
	return Array.from({ length: parts }, (_, index) => {
		const [start, end] = [index / parts, (index + 1) / parts];
		const [p, q, ps, qs] = [point(start), point(end), slope(start), slope(end)];
		// Halfway between where each end alone would put it.
		const control = axes((i) => (p[i] + q[i]) / 2 + ((ps[i] - qs[i]) * (end - start)) / 4);
		return [control, q];
	});
}

const axes = (of: (axis: 0 | 1) => number): Point => [of(0), of(1)];
