import type { DrawnFont } from './drawnFont';

/** What a member can change on a PDF, or an administrator for everyone (#1722). */
export const PDF_FACES = ['budgetpilot', 'geist', 'rounded', 'narrow', 'serif', 'mono'] as const;
/** `own`: the font a member brought, or the administrator's (`drawnFont.ts`). */
export const PDF_FACE_CHOICES = [...PDF_FACES, 'own'] as const;
export type PdfFace = (typeof PDF_FACE_CHOICES)[number];

/** The head: a dark panel, white, which spares a printer, or the chosen colour. */
export const PDF_GROUNDS = ['ink', 'paper', 'accent'] as const;
export type PdfGround = (typeof PDF_GROUNDS)[number];

export const PDF_MOTIFS = ['ribbon', 'weave', 'relief', 'none'] as const;
export type PdfMotif = (typeof PDF_MOTIFS)[number];

/** `default`: the administrator's logo for a member, BudgetPilot's for the administrator. */
export const PDF_LOGOS = ['default', 'own', 'none'] as const;
export type PdfLogo = (typeof PDF_LOGOS)[number];

export const PDF_LOGO_SIZES = ['small', 'medium', 'large'] as const;
export type PdfLogoSize = (typeof PDF_LOGO_SIZES)[number];

export const MAX_PDF_TITLE = 60;
export const MAX_PDF_FOOTER = 80;

export interface PdfStyle {
	titleFace: PdfFace;
	/** Of everything but the titles. */
	face: PdfFace;
	ground: PdfGround;
	motif: PdfMotif;
	/** « #rrggbb », any of them: a text over it takes its colour from `headColors`. */
	accent: string;
	logo: PdfLogo;
	logoSize: PdfLogoSize;
	/** A white plate behind a picture on a dark or coloured head. A white logo needs none. */
	logoPlate: boolean;
	/** In place of the file's own title and of « BudgetPilot » in the footer. Empty for those. */
	title: string;
	footer: string;
	/** The parts that can be left out. The transactions always stay. */
	totals: boolean;
	categories: boolean;
	bars: boolean;
	accounts: boolean;
	date: boolean;
}

export const DEFAULT_PDF_STYLE: PdfStyle = {
	titleFace: 'budgetpilot',
	face: 'budgetpilot',
	ground: 'ink',
	motif: 'ribbon',
	accent: '#a3e635',
	logo: 'default',
	logoSize: 'medium',
	logoPlate: true,
	title: '',
	footer: '',
	totals: true,
	categories: true,
	bars: true,
	accounts: true,
	date: true
};

/** Offered in one press. Neither rose nor emerald: on this page they would read as money. */
export const PDF_ACCENTS = ['#a3e635', '#38bdf8', '#8b5cf6', '#f59e0b', '#a1a1aa'] as const;

/** A text of the member's as it is stored: one line, without what cannot be seen. */
export const cleanPdfText = (text: string): string =>
	text
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();

/** Gives the value an option takes, or undefined for one that is not offered. */
type Read<T> = (value: unknown) => T | undefined;
const oneOf =
	<T extends string>(all: readonly T[]): Read<T> =>
	(value) =>
		all.find((one) => one === value);
const onOrOff: Read<boolean> = (value) => (typeof value === 'boolean' ? value : undefined);
const text =
	(max: number): Read<string> =>
	(value) =>
		// The length first: cleaning a huge text would be the costly part.
		typeof value === 'string' && value.length <= max ? cleanPdfText(value) : undefined;

/**
 * Every option, once: a new one is a line here and in `PdfStyle`, with its default, and needs no
 * migration. The form, the database and a backup are all read through it.
 */
const OPTIONS: { [Key in keyof PdfStyle]: Read<PdfStyle[Key]> } = {
	titleFace: oneOf(PDF_FACE_CHOICES),
	face: oneOf(PDF_FACE_CHOICES),
	ground: oneOf(PDF_GROUNDS),
	motif: oneOf(PDF_MOTIFS),
	accent: (value) =>
		typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined,
	logo: oneOf(PDF_LOGOS),
	logoSize: oneOf(PDF_LOGO_SIZES),
	logoPlate: onOrOff,
	title: text(MAX_PDF_TITLE),
	footer: text(MAX_PDF_FOOTER),
	totals: onOrOff,
	categories: onOrOff,
	bars: onOrOff,
	accounts: onOrOff,
	date: onOrOff
};
const KEYS = Object.keys(OPTIONS) as (keyof PdfStyle)[];

function read(given: unknown, refuse: boolean): PdfStyle | null {
	if (typeof given !== 'object' || given === null) return refuse ? null : { ...DEFAULT_PDF_STYLE };
	const style: Record<string, unknown> = { ...DEFAULT_PDF_STYLE };
	for (const key of KEYS) {
		if (!Object.hasOwn(given, key)) continue;
		const value = OPTIONS[key]((given as Record<string, unknown>)[key]);
		if (value !== undefined) style[key] = value;
		else if (refuse) return null;
	}
	return style as unknown as PdfStyle;
}

/** A form or a backup. Null when one value is not offered; an option it does not name is default. */
export const readPdfStyle = (given: unknown): PdfStyle | null => read(given, true);

/** What the database holds: an option another version stored and this one lacks is the default. */
export function storedPdfStyle(json: string): PdfStyle {
	let given: unknown;
	try {
		given = JSON.parse(json);
	} catch {
		given = null;
	}
	return read(given, false)!;
}

/** What a file is drawn with. */
export interface PdfLook extends Omit<PdfStyle, 'logo'> {
	/** None, a PNG that went through `cleanLogo`, or ours. */
	logo: Uint8Array<ArrayBuffer> | 'budgetpilot' | null;
	/** What the face `own` is, once `readDrawnFont` took it. No face is `own` without it. */
	font: DrawnFont | null;
}

/** A colour with `part` of another in it: the side of a ribbon's face that is beside a fold. */
export function mix(color: string, other: string, part: number): string {
	const channel = (from: string, at: number) => parseInt(from.slice(at, at + 2), 16);
	return `#${[1, 3, 5]
		.map((at) => Math.round(channel(color, at) * (1 - part) + channel(other, at) * part))
		.map((value) => value.toString(16).padStart(2, '0'))
		.join('')}`;
}

const INK = '#09090b';
/** How light a colour is to the eye, from 0 to 1 (WCAG 2.2, relative luminance). */
function luminance(color: string): number {
	const [red, green, blue] = [1, 3, 5]
		.map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
		.map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export interface HeadColors {
	ground: string;
	ink: string;
	muted: string;
	/** The weave and the relief, for the eye alone. */
	faint: string;
	/** The front of the ribbon and its shadow beside a fold, then its back. */
	front: readonly [lit: string, shaded: string];
	back: readonly [lit: string, shaded: string];
	/** What stands out: one line of the relief, the mark at the top of the next pages. */
	mark: string;
}

/** zinc-50, zinc-400, zinc-700 on black, or ink, zinc-600, zinc-300 on white. */
export function headColors(ground: PdfGround, accent: string): HeadColors {
	const back = [accent, mix(accent, INK, 0.2)] as const;
	if (ground === 'ink')
		return {
			...{ ground: INK, ink: '#fafafa', muted: '#a1a1aa', faint: '#3f3f46' },
			...{ front: ['#fafafa', '#cacaca'], back, mark: accent }
		};
	if (ground === 'paper')
		return {
			...{ ground: '#ffffff', ink: INK, muted: '#52525b', faint: '#d4d4d8' },
			...{ front: [INK, '#3f3f46'], back, mark: accent }
		};
	// Pure black or white: on any colour at all, one of the two keeps 4.5 to 1 (WCAG 2.2, 1.4.3), so
	// the smaller line takes it whole too.
	const light = luminance(accent);
	const dark = (light + 0.05) / 0.05 >= 1.05 / (light + 0.05);
	const [ink, other] = dark ? ['#000000', '#ffffff'] : ['#ffffff', '#000000'];
	const turned = mix(accent, other, 0.5);
	return {
		...{ ground: accent, ink, muted: ink, faint: mix(accent, ink, 0.24), mark: ink },
		front: [ink, mix(ink, accent, 0.25)],
		back: [turned, mix(turned, '#000000', 0.15)]
	};
}

/** The box a picture is drawn in, in points, whatever its shape, and the height of our own logo. */
export const LOGO_BOXES: Record<PdfLogoSize, { width: number; height: number; own: number }> = {
	small: { width: 112, height: 28, own: 17 },
	medium: { width: 168, height: 44, own: 22 },
	large: { width: 236, height: 64, own: 30 }
};
const LOGO_LEFT = 42;
const PLATE_PAD = 8;

/**
 * Where the logo stands, its plate when it has one, and where the title starts under it. `shape` is
 * the picture's own, `ours` when it is BudgetPilot's, which on a colour always has its plate: its
 * ribbon could be of that very colour.
 */
export function placeLogo(
	{ ground, logoSize, logoPlate }: Pick<PdfStyle, 'ground' | 'logoSize' | 'logoPlate'>,
	shape: { width: number; height: number; ours: boolean } | null
) {
	const TITLE_TOP = 104;
	if (!shape) return { logo: null, plate: null, titleTop: TITLE_TOP };
	const box = LOGO_BOXES[logoSize];
	const scale = shape.ours
		? box.own / shape.height
		: Math.min(box.width / shape.width, box.height / shape.height);
	const [width, height] = [shape.width * scale, shape.height * scale];
	const plated = shape.ours ? ground === 'accent' : logoPlate && ground !== 'paper';
	const pad = plated ? PLATE_PAD : 0;
	const top = shape.ours && !plated ? 40 : 28;
	const plate = { x: LOGO_LEFT, y: top, width: width + 2 * pad, height: height + 2 * pad };
	return {
		logo: { x: LOGO_LEFT + pad, y: top + pad, width, height },
		plate: plated ? plate : null,
		titleTop: Math.max(TITLE_TOP, top + plate.height + 14)
	};
}

/** The size of the title: it gives way to stay on one line, down to 20 points, then takes several. */
export const titleSize = (widthAt34: number, across: number) =>
	Math.max(20, Math.min(34, (34 * across) / widthAt34));

/** Pixels, over four per point at the largest size: sharp on paper, and a bound on what is decoded. */
export const MAX_LOGO_PIXELS = { width: 1008, height: 1008 };
export const MAX_LOGO_BYTES = 512 * 1024;
