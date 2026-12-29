/** What a member can change on a PDF, or an administrator for everyone (#1722). */
export const PDF_FACES = ['budgetpilot', 'geist', 'serif', 'mono'] as const;
export type PdfFace = (typeof PDF_FACES)[number];

/** `ink`: the head is a dark panel. `paper`: the same on white, which spares a printer. */
export const PDF_GROUNDS = ['ink', 'paper'] as const;
export type PdfGround = (typeof PDF_GROUNDS)[number];

export const PDF_MOTIFS = ['ribbon', 'weave', 'none'] as const;
export type PdfMotif = (typeof PDF_MOTIFS)[number];

/** `default`: the administrator's logo for a member, BudgetPilot's for the administrator. */
export const PDF_LOGOS = ['default', 'own', 'none'] as const;
export type PdfLogo = (typeof PDF_LOGOS)[number];

export interface PdfStyle {
	face: PdfFace;
	ground: PdfGround;
	motif: PdfMotif;
	/** « #rrggbb ». Decoration only, never under or behind a text, so every colour is allowed. */
	accent: string;
	logo: PdfLogo;
	/** The parts that can be left out. The transactions always stay. */
	totals: boolean;
	categories: boolean;
}

export const DEFAULT_PDF_STYLE: PdfStyle = {
	face: 'budgetpilot',
	ground: 'ink',
	motif: 'ribbon',
	accent: '#a3e635',
	logo: 'default',
	totals: true,
	categories: true
};

/** Offered in one press. Neither rose nor emerald: on this page they would read as money. */
export const PDF_ACCENTS = ['#a3e635', '#38bdf8', '#8b5cf6', '#f59e0b', '#a1a1aa'] as const;

const isOneOf = <T extends string>(all: readonly T[], value: unknown): value is T =>
	(all as readonly unknown[]).includes(value);

/** Null when one value is not offered: a form or a file made by hand. */
export function readPdfStyle(given: Record<keyof PdfStyle, unknown>): PdfStyle | null {
	const { face, ground, motif, logo, totals, categories } = given;
	const accent = typeof given.accent === 'string' ? given.accent.toLowerCase() : '';
	return isOneOf(PDF_FACES, face) &&
		isOneOf(PDF_GROUNDS, ground) &&
		isOneOf(PDF_MOTIFS, motif) &&
		isOneOf(PDF_LOGOS, logo) &&
		/^#[0-9a-f]{6}$/.test(accent) &&
		typeof totals === 'boolean' &&
		typeof categories === 'boolean'
		? { face, ground, motif, accent, logo, totals, categories }
		: null;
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
/** The colours of the head on each ground: zinc-50, zinc-400, zinc-700, or ink, zinc-600, zinc-300. */
export const HEAD_COLORS = {
	ink: { ground: INK, ink: '#fafafa', shaded: '#cacaca', muted: '#a1a1aa', faint: '#3f3f46' },
	paper: { ground: '#ffffff', ink: INK, shaded: '#3f3f46', muted: '#52525b', faint: '#d4d4d8' }
} as const satisfies Record<PdfGround, Record<string, string>>;
export const accentShaded = (accent: string) => mix(accent, INK, 0.2);

/** The box a logo of one's own is drawn in, in points, whatever its shape. */
export const LOGO_BOX = { width: 168, height: 44 };
/** Pixels, three per point at the box's size: sharp on paper, and a bound on what is decoded. */
export const MAX_LOGO_PIXELS = { width: 1008, height: 1008 };
export const MAX_LOGO_BYTES = 512 * 1024;
