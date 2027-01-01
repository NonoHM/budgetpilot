import { untrack } from 'svelte';
import { cubicInOut } from 'svelte/easing';
import { Tween } from 'svelte/motion';
import { MOTION, prefersReducedMotion } from './motion';

export interface Point {
	readonly x: number;
	readonly y: number;
}
/** A slice of a ring: where it starts and how long it is, as parts of the whole. */
export interface Arc {
	readonly color: string;
	readonly start: number;
	readonly share: number;
}

const between = (a: number, b: number, t: number) => a + (b - a) * t;

/** The height of a curve above `x`. */
export function heightAt(curve: readonly Point[], x: number): number {
	const next = curve.findIndex((point) => point.x >= x);
	if (next <= 0) return curve.at(next === 0 ? 0 : -1)!.y;
	const [a, b] = [curve[next - 1], curve[next]];
	return between(a.y, b.y, (x - a.x) / (b.x - a.x));
}

/** One curve becoming another, with the corners of both, so neither loses a detail on the way. */
export function betweenCurves(
	from: readonly Point[],
	to: readonly Point[]
): (t: number) => readonly Point[] {
	// Nothing, or one day, has no shape to start from.
	if (from.length < 2 || to.length < 2) return () => to;
	const along = (curve: readonly Point[]) => {
		const [start, end] = [curve[0].x, curve[curve.length - 1].x];
		return {
			corners: curve.map((point) => (point.x - start) / (end - start || 1)),
			at: (part: number) => {
				const x = between(start, end, part);
				return { x, y: heightAt(curve, x) };
			}
		};
	};
	const [before, after] = [along(from), along(to)];
	const corners = [...new Set([...before.corners, ...after.corners])].sort((a, b) => a - b);
	const pairs = corners.map((part) => [before.at(part), after.at(part)] as const);
	return (t) => pairs.map(([a, b]) => ({ x: between(a.x, b.x, t), y: between(a.y, b.y, t) }));
}

/** Slice by slice, by rank: the ring stays whole on the way. One side's spare slices have no length. */
export function betweenRings(
	from: readonly Arc[],
	to: readonly Arc[]
): (t: number) => readonly Arc[] {
	const spare = { start: 1, share: 0 };
	const ranks = [...(from.length > to.length ? from : to).keys()];
	return (t) =>
		ranks.map((i) => {
			const [a, b] = [from[i] ?? spare, to[i] ?? spare];
			return {
				color: (to[i] ?? from[i]).color,
				start: between(a.start, b.start, t),
				share: between(a.share, b.share, t)
			};
		});
}

/**
 * What a chart draws: `.current` goes from the old drawing to the new one when the member chooses
 * another period, and from wherever it is if they choose again on the way. It changes at once on
 * arrival, when only the figures or the size change, and for the arrows, which are pressed in series.
 */
export function redrawn<T extends readonly unknown[]>(
	period: () => unknown,
	drawing: () => T,
	interpolate: (from: T, to: T) => (t: number) => T
): { readonly current: T } {
	const tween = new Tween(untrack(drawing), { interpolate, easing: cubicInOut });
	let last = untrack(period);
	$effect.pre(() => {
		const [now, next] = [period(), drawing()];
		const moves =
			now !== last &&
			// Nothing drawn yet: an empty chart that gets its figures is an arrival.
			untrack(() => tween.current).length > 0 &&
			!prefersReducedMotion() &&
			!document.querySelector('[role="radiogroup"] :focus-visible');
		last = now;
		untrack(() => tween.set(next, { duration: moves ? MOTION.redrawMs : 0 }));
	});
	return tween;
}

/** The path of a curve, or of the band between it and `floor`. */
export function pathOf(curve: readonly Point[], floor?: readonly Point[]): string {
	if (floor && curve.length < 2) return '';
	const points = floor ? [...curve, ...[...floor].reverse()] : curve;
	const path = points.map((point, i) => `${i === 0 ? 'M' : 'L'}${point.x},${point.y}`).join(' ');
	return floor ? `${path} Z` : path;
}
/** The straight floor under a curve, at the height `y`. */
export const floorUnder = (curve: readonly Point[], y: number): readonly Point[] =>
	curve.length < 2
		? []
		: [
				{ x: curve[0].x, y },
				{ x: curve[curve.length - 1].x, y }
			];
