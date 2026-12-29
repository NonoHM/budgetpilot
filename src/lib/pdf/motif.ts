/**
 * The drawing at the head of a PDF, as plain paths, in points of an A4 page (DESIGN.md, « On paper »).
 * The server draws them in the file and the settings preview in SVG: one picture.
 */
export const PAGE_WIDTH = 595.28;
/** The shortest head there is; a long list of filters makes it taller, never the drawing. */
export const HEAD_HEIGHT = 214;
/** Without a ground or a drawing, the head is only as tall as its text. */
export const PLAIN_HEAD_HEIGHT = 160;
/** Where the drawing starts, so the title never runs under it. */
export const MOTIF_LEFT = 318;

const point = (x: number, y: number) => `${+x.toFixed(1)} ${+y.toFixed(1)}`;

const DEPTH = 54;
/**
 * The logo's ribbon let out, upper edge fold by fold: it enters from above and leaves rising, since a
 * line that ends lower than it began reads as a loss on a page of money.
 */
const FOLDS = [
	[306, -84],
	[372, 86],
	[430, 22],
	[492, 146],
	[604, 26]
] as const;

interface Face {
	d: string;
	/** Of the logo: its fronts go down, its back comes up and carries the accent. */
	side: 'front' | 'back';
	/** Left and right edges. The left one is beside a fold, so in its shadow. */
	left: number;
	right: number;
}

export const RIBBON: readonly Face[] = FOLDS.slice(1).map(([x, y], index) => {
	const [fromX, fromY] = FOLDS[index];
	return {
		d: `M${fromX} ${fromY}L${x} ${y}V${y + DEPTH}L${fromX} ${fromY + DEPTH}Z`,
		side: y > fromY ? 'front' : 'back',
		left: fromX,
		right: x
	};
});

const STEP = 13;
const TICK = 5;

/** Short strokes on a grid, turned by the same slope as the folds, longer to the right. */
export function weave(height: number): string {
	let d = '';
	for (let y = STEP / 2; y < height; y += STEP)
		for (let x = MOTIF_LEFT; x < PAGE_WIDTH; x += STEP) {
			const angle = Math.sin(x / 62) * 1.05 + Math.cos(y / 48) * 0.5;
			const long = TICK * Math.min(1, (x - MOTIF_LEFT + 20) / 90);
			const dx = (Math.cos(angle) * long) / 2;
			const dy = (Math.sin(angle) * long) / 2;
			d += `M${point(x - dx, y - dy)}L${point(x + dx, y + dy)}`;
		}
	return d;
}

const LINES = 19;
/**
 * The contour lines of a slope that rises to the right, two hills in it. They never cross: a line is
 * pushed up by less than what separates it from the next. `RELIEF_MARK` is the one that stands out.
 */
export const RELIEF: readonly string[] = Array.from({ length: LINES }, (_, index) => {
	const base = -34 + index * 19;
	const points: string[] = [];
	for (let x = MOTIF_LEFT; x <= PAGE_WIDTH + 6; x += 6) {
		const across = (x - MOTIF_LEFT) / (PAGE_WIDTH - MOTIF_LEFT);
		const hill = (at: number, wide: number) => Math.exp(-(((across - at) / wide) ** 2));
		// Highest around the middle lines, flat at the ends.
		const push = Math.exp(-(((base - 150) / 92) ** 2));
		const y = base - 34 * across - push * (62 * hill(0.36, 0.17) + 84 * hill(0.88, 0.2));
		points.push(point(x, y));
	}
	return `M${points.join('L')}`;
});
export const RELIEF_MARK = 9;
