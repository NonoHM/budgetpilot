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

export function textEms(text: string): number {
	return [...text].reduce(
		(sum, char) => sum + (WIDTHS.find(([pattern]) => pattern.test(char))?.[1] ?? OTHER),
		0
	);
}

/** The widest of several texts, for figures that share one size. */
export function widestEms(texts: string[]): number {
	return Math.max(1, ...texts.map(textEms));
}

/** Where a floating card of `size` starts so that it stays inside `room`, as near `start` as it can. */
export function keepInside(start: number, size: number, room: number): number {
	return Math.max(0, Math.min(start, room - size));
}

/**
 * A `font-size` that stays at `max` while a text of `ems` fits the nearest `@container`, and shrinks
 * just enough to fit beyond that, down to 12 px: past the floor, the layout gives the text its own
 * line. `reserve` is the width taken by what stands beside the text.
 */
export function fitFontSize(max: string, ems: number, reserve = '0px'): string {
	return `max(0.75rem, min(${max}, calc((100cqi - ${reserve}) / ${ems.toFixed(3)})))`;
}

/**
 * A `font-size` for figures side by side in a wrapping row, `gaps` apart: they shrink together down
 * to 12 px. Past that each is sized for a line of its own, which makes the row wrap. The factor
 * turns « under 12 px » into a switch, which CSS has no other way to write.
 */
export function fitRowFontSize(
	max: string,
	texts: string[],
	gaps: string,
	reserve = '0px'
): string {
	const together = texts.reduce((sum, text) => sum + textEms(text), 0) || 1;
	const row = `(100cqi - ${reserve} - ${gaps}) / ${together.toFixed(3)}`;
	const alone = `(100cqi - ${reserve}) / ${widestEms(texts).toFixed(3)}`;
	return `min(${max}, max(${row}, min(${alone}, (0.75rem - ${row}) * 999)))`;
}
