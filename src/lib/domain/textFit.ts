/**
 * How much room a figure needs, worked out from its characters, so the server can size it before
 * any browser measures it (#1744). Widths are in em, read off the app's font at its heaviest weight
 * with `tabular-nums`; `textFit.svelte.spec.ts` compares them with what a browser draws.
 */
const WIDTHS: [RegExp, number][] = [
	[/\d/, 0.622],
	[/\s/, 0.252],
	[/[.,'’]/, 0.23],
	[/-/, 0.402],
	[/[−+]/, 0.568],
	[/W/, 1.01],
	[/[M€]/, 0.83],
	[/[I]/, 0.27],
	[/[A-Z$£₫]/, 0.68]
];
const OTHER = 0.7;

const charEms = (char: string) => WIDTHS.find(([pattern]) => pattern.test(char))?.[1] ?? OTHER;

export function textEms(text: string): number {
	return [...text].reduce((sum, char) => sum + charEms(char), 0);
}

/**
 * The most a text takes at a size known in px. Some browsers, on Linux above all, draw each
 * character on whole pixels: at 14 px a digit takes 9 px instead of 8.7, 6 px over a long amount.
 */
export function textPx(text: string, size: number): number {
	const rounded = [...text].reduce((sum, char) => sum + Math.round(charEms(char) * size), 0);
	return Math.max(textEms(text) * size, rounded);
}

/** That rounding at a size CSS works out: half a pixel a character at most. */
const ROUNDING = 0.5;

/** The widest of several texts, for figures that share one size. */
export function widestEms(texts: string[]): number {
	return Math.max(1, ...texts.map(textEms));
}

/** Where a floating card of `size` starts so that it stays inside `room`, as near `start` as it can. */
export function keepInside(start: number, size: number, room: number): number {
	return Math.max(0, Math.min(start, room - size));
}

/** A length CSS turns into `max` once it is above zero: « take `max` when the text fits at it ». */
const whenFits = (room: string, px: number) => `(${room} - ${(px / 16).toFixed(3)}rem) * 999`;

/**
 * A `font-size` that stays at `max` rem while the widest of `texts` fits the nearest `@container`,
 * and shrinks just enough to fit beyond that, down to 12 px: past the floor, the layout gives the
 * text its own line. `reserve` is the width taken by what stands beside the text.
 */
export function fitFontSize(max: number, texts: string[], reserve = '0px'): string {
	const room = `(100cqi - ${reserve})`;
	const longest = Math.max(0, ...texts.map((text) => text.length));
	const shrunk = `(${room} - ${longest * ROUNDING}px) / ${widestEms(texts).toFixed(3)}`;
	const widest = Math.max(0, ...texts.map((text) => textPx(text, max * 16)));
	return `max(0.75rem, min(${max}rem, max(${shrunk}, ${whenFits(room, widest)})))`;
}

/**
 * A `font-size` for figures side by side in a row, `gaps` apart: they shrink together down to
 * 12 px. Past that each is sized for a line of its own, which the layout gives it. The factor
 * turns « under 12 px » into a switch, which CSS has no other way to write.
 */
export function fitRowFontSize(
	max: number,
	texts: string[],
	gaps: string,
	reserve = '0px'
): string {
	const room = `(100cqi - ${reserve} - ${gaps})`;
	const joined = texts.join('');
	const row = `(${room} - ${joined.length * ROUNDING}px) / ${(textEms(joined) || 1).toFixed(3)}`;
	const alone = fitFontSize(max, texts, reserve);
	return `min(${max}rem, max(${row}, ${whenFits(room, textPx(joined, max * 16))}, min(${alone}, (0.75rem - ${row}) * 999)))`;
}
