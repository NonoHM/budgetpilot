/**
 * A font a member brought, as nothing but its drawings: for each character, how wide it is and the
 * outlines of its shape (#1722). The browser reads the file they picked (`fontFile.ts`) and sends
 * this; the server checks each number of it and writes a TrueType file of its own from them, so it
 * never opens a font it was sent: tables, programs and counts of a file are what font readers fall
 * for.
 *
 * 16-bit words, low byte first: a mark, the height above and under the line, then the regular
 * drawing and the bold one, each a count of characters and, for each, its code, its width, its
 * count of outlines and, for each, its count of points and their x, y and « on the curve ».
 */
export const DRAWN_EM = 2000;
export const MAX_DRAWN_FONT_BYTES = 768 * 1024;
const MARK = 0x4246;

/** What a page can be laid out with, whatever the letters look like: heights and widths. */
export const DRAWN_ASCENT = { min: 0.6 * DRAWN_EM, max: 1.15 * DRAWN_EM };
export const DRAWN_DESCENT = { min: 0.1 * DRAWN_EM, max: 0.45 * DRAWN_EM };
export const MAX_DRAWN_WIDTH = 2 * DRAWN_EM;
/** How far from its place a shape may reach. */
export const MAX_DRAWN_REACH = 3 * DRAWN_EM;
const MAX_CHARACTERS = 3000;
/** In one character. fontkit looks through them again for each point when it embeds one. */
export const MAX_OUTLINES = 512;
/** The figures, the letters and the spaces of an amount: without them no page can be written. */
export const NEEDED: readonly number[] = [
	...Array.from({ length: 0x7f - 0x20 }, (_, index) => 0x20 + index),
	0xa0,
	0x202f
];

/** Points as x, y, on, one after the other. */
type Outline = readonly number[];
export interface DrawnCharacter {
	code: number;
	width: number;
	outlines: readonly Outline[];
}
export interface DrawnFont {
	ascent: number;
	descent: number;
	regular: readonly DrawnCharacter[];
	/** Null when there is one drawing for both. */
	bold: readonly DrawnCharacter[] | null;
}

export function packDrawnFont({
	ascent,
	descent,
	regular,
	bold
}: DrawnFont): Uint8Array<ArrayBuffer> {
	const words = [MARK, ascent, descent];
	for (const drawing of [regular, bold ?? []]) {
		words.push(drawing.length);
		for (const { code, width, outlines } of drawing) {
			words.push(code, width, outlines.length);
			for (const outline of outlines) {
				words.push(outline.length / 3);
				for (const word of outline) words.push(word);
			}
		}
	}
	const bytes = new Uint8Array(words.length * 2);
	const view = new DataView(bytes.buffer);
	words.forEach((word, index) => view.setInt16(index * 2, word, true));
	return bytes;
}

/** Null unless every number is one a font written here can hold, and nothing is left over. */
export function readDrawnFont(bytes: Uint8Array): DrawnFont | null {
	if (bytes.length > MAX_DRAWN_FONT_BYTES || bytes.length % 2) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let at = 0;
	const within = (min: number, max: number, signed = false): number => {
		const word = signed ? view.getInt16(at, true) : view.getUint16(at, true);
		at += 2;
		if (word < min || word > max) throw new RangeError();
		return word;
	};
	const reach = () => within(-MAX_DRAWN_REACH, MAX_DRAWN_REACH, true);
	const drawing = () => {
		let last = -1;
		const count = within(0, MAX_CHARACTERS);
		const characters: DrawnCharacter[] = [];
		for (let index = 0; index < count; index++) {
			// Each once, in order. The surrogates are halves of a character, not one.
			const code = within(Math.max(0x20, last + 1), 0xfffd);
			if (code >= 0xd800 && code <= 0xdfff) throw new RangeError();
			last = code;
			const width = within(0, MAX_DRAWN_WIDTH);
			const outlines: number[][] = [];
			let points = 0;
			for (let left = within(0, MAX_OUTLINES); left > 0; left--) {
				const outline: number[] = [];
				const size = within(2, 0xffff);
				points += size;
				if (points > 0xffff) throw new RangeError();
				for (let point = 0; point < size; point++) outline.push(reach(), reach(), within(0, 1));
				outlines.push(outline);
			}
			characters.push({ code, width, outlines });
		}
		return characters;
	};
	try {
		within(MARK, MARK);
		const ascent = within(DRAWN_ASCENT.min, DRAWN_ASCENT.max);
		const descent = within(DRAWN_DESCENT.min, DRAWN_DESCENT.max);
		const [regular, bold] = [drawing(), drawing()];
		if (at !== bytes.length) return null;
		if (!holdsNeeded(regular) || (bold.length > 0 && !holdsNeeded(bold))) return null;
		return { ascent, descent, regular, bold: bold.length > 0 ? bold : null };
	} catch {
		// Past the end, or a number out of its bounds.
		return null;
	}
}

function holdsNeeded(drawing: readonly DrawnCharacter[]): boolean {
	const held = new Set(drawing.map(({ code }) => code));
	return NEEDED.every((code) => held.has(code));
}

/** What both drawings can write. */
export function charactersOfDrawn({ regular, bold }: DrawnFont): Set<number> {
	const codes = new Set(regular.map(({ code }) => code));
	return bold ? new Set(bold.map(({ code }) => code).filter((code) => codes.has(code))) : codes;
}

/** A TrueType file of one drawing: plain outlines, no program, no composite, no feature. */
export function writeTrueType(
	font: DrawnFont,
	weight: 'regular' | 'bold'
): Uint8Array<ArrayBuffer> {
	const characters = font[weight] ?? font.regular;
	const name = `MemberFont-${weight === 'bold' ? 'Bold' : 'Regular'}`;
	const shapes = characters.map(({ outlines }) => shapeOf(outlines));
	const box = shapes.reduce(
		(all, { box: one }) => [
			Math.min(all[0], one[0]),
			Math.min(all[1], one[1]),
			Math.max(all[2], one[2]),
			Math.max(all[3], one[3])
		],
		[0, 0, 0, 0]
	);

	const glyf = new Writer();
	const loca = new Writer().u32(0);
	const hmtx = new Writer().u16(DRAWN_EM / 2, 0);
	// The glyph of what is missing comes first, and is empty: nothing missing is ever written.
	loca.u32(0);
	shapes.forEach((shape, index) => {
		glyf.bytes(shape.bytes);
		loca.u32(glyf.length);
		hmtx.u16(characters[index].width, shape.box[0]);
	});
	const count = characters.length + 1;
	const most = (of: (shape: Shape) => number) =>
		shapes.reduce((max, one) => Math.max(max, of(one)), 0);
	const widest = characters.reduce((max, { width }) => Math.max(max, width), 0);

	const cmap = new Writer()
		.u16(0, 1, 3, 10)
		.u32(12)
		.u16(12, 0)
		.u32(16 + 12 * characters.length, 0);
	cmap.u32(characters.length);
	characters.forEach(({ code }, index) => cmap.u32(code, code, index + 1));

	const names = [1, 2, 4, 6].map((id) => ({ id, text: id === 2 ? 'Regular' : name }));
	const nameTable = new Writer().u16(0, names.length, 6 + 12 * names.length);
	const letters = new Writer();
	for (const { id, text } of names) {
		nameTable.u16(3, 1, 0x409, id, text.length * 2, letters.length);
		for (const letter of text) letters.u16(letter.charCodeAt(0));
	}
	nameTable.bytes(letters.done());

	const head = new Writer().u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5).u16(0b11, DRAWN_EM);
	head.u32(0, 0, 0, 0).u16(...box, 0, 8, 2, 1, 0);
	const hhea = new Writer().u32(0x00010000).u16(font.ascent, -font.descent, 0, widest);
	hhea.u16(0, 0, box[2], 1, 0, 0, 0, 0, 0, 0, 0, count);
	const maxp = new Writer().u32(0x00010000);
	maxp.u16(
		count,
		most(({ points }) => points),
		most(({ outlines }) => outlines)
	);
	maxp.u16(0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0);
	const os2 = new Writer().u16(4, DRAWN_EM / 2, weight === 'bold' ? 700 : 400, 5, 0);
	os2
		.u16(...new Array(11).fill(0))
		.u32(0, 0, 0, 0, 0, 0, 0)
		.u16(0);
	os2.u32(0x20202020).u16(weight === 'bold' ? 0x20 : 0x40);
	os2.u16(characters[0].code, characters.at(-1)!.code);
	os2.u16(font.ascent, -font.descent, 0, font.ascent, font.descent).u32(1, 0);
	os2.u16(DRAWN_EM * 0.5, DRAWN_EM * 0.7, 0, 0x20, 0);
	const post = new Writer().u32(0x00030000, 0).u16(-DRAWN_EM / 10, DRAWN_EM / 20);
	post.u32(0, 0, 0, 0, 0);

	return assemble({
		'OS/2': os2,
		cmap,
		glyf,
		head,
		hhea,
		hmtx,
		loca,
		maxp,
		name: nameTable,
		post
	});
}

interface Shape {
	bytes: Uint8Array;
	box: readonly [number, number, number, number];
	points: number;
	outlines: number;
}

function shapeOf(outlines: DrawnCharacter['outlines']): Shape {
	const points = outlines.flatMap((outline) =>
		Array.from({ length: outline.length / 3 }, (_, index) =>
			outline.slice(3 * index, 3 * index + 3)
		)
	);
	if (points.length === 0)
		return { bytes: new Uint8Array(), box: [0, 0, 0, 0], points: 0, outlines: 0 };
	const box = points.reduce<[number, number, number, number]>(
		(all, [x, y]) => [
			Math.min(all[0], x),
			Math.min(all[1], y),
			Math.max(all[2], x),
			Math.max(all[3], y)
		],
		[Infinity, Infinity, -Infinity, -Infinity]
	);
	const shape = new Writer().u16(outlines.length, ...box);
	let end = -1;
	for (const outline of outlines) shape.u16((end += outline.length / 3));
	shape.u16(0);
	for (const [, , on] of points) shape.u8(on);
	for (const axis of [0, 1])
		points.forEach((point, index) => shape.u16(point[axis] - (points[index - 1]?.[axis] ?? 0)));
	return { bytes: shape.done(), box, points: points.length, outlines: outlines.length };
}

function assemble(tables: Record<string, Writer>): Uint8Array<ArrayBuffer> {
	const parts = Object.entries(tables).map(([tag, table]) => ({ tag, bytes: table.done() }));
	const power = Math.floor(Math.log2(parts.length));
	const file = new Writer().u32(0x00010000);
	file.u16(parts.length, 16 * 2 ** power, power, 16 * (parts.length - 2 ** power));
	let offset = 12 + 16 * parts.length;
	let headAt = 0;
	for (const { tag, bytes } of parts) {
		for (const letter of tag) file.u8(letter.charCodeAt(0));
		file.u32(sum(bytes), offset, bytes.length);
		if (tag === 'head') headAt = offset;
		offset += bytes.length + padding(bytes.length);
	}
	for (const { bytes } of parts) file.bytes(bytes).u8(...new Array(padding(bytes.length)).fill(0));
	const whole = file.done();
	new DataView(whole.buffer).setUint32(headAt + 8, (0xb1b0afba - sum(whole)) >>> 0);
	return whole;
}

const padding = (length: number) => (4 - (length % 4)) % 4;

function sum(bytes: Uint8Array): number {
	let total = 0;
	for (let at = 0; at < bytes.length; at++)
		total = (total + bytes[at] * 2 ** (24 - 8 * (at % 4))) % 2 ** 32;
	return total;
}

/** High byte first, as TrueType is, in a buffer that grows. */
class Writer {
	#bytes = new Uint8Array(1024);
	length = 0;

	#room(more: number): DataView {
		if (this.length + more > this.#bytes.length) {
			const wider = new Uint8Array(2 * (this.length + more));
			wider.set(this.#bytes);
			this.#bytes = wider;
		}
		return new DataView(this.#bytes.buffer);
	}
	u8(...values: number[]): this {
		const view = this.#room(values.length);
		for (const value of values) view.setUint8(this.length++, value);
		return this;
	}
	u16(...values: number[]): this {
		const view = this.#room(2 * values.length);
		for (const value of values) {
			view.setInt16(this.length, value);
			this.length += 2;
		}
		return this;
	}
	u32(...values: number[]): this {
		const view = this.#room(4 * values.length);
		for (const value of values) {
			view.setUint32(this.length, value);
			this.length += 4;
		}
		return this;
	}
	bytes(more: Uint8Array): this {
		this.#room(more.length);
		this.#bytes.set(more, this.length);
		this.length += more.length;
		return this;
	}
	done(): Uint8Array<ArrayBuffer> {
		return this.#bytes.slice(0, this.length);
	}
}
