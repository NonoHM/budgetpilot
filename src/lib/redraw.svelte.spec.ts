import { flushSync } from 'svelte';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOTION } from './motion';
import {
	betweenCurves,
	betweenRings,
	floorUnder,
	heightAt,
	pathOf,
	redrawn,
	type Point
} from './redraw.svelte';

const line = (...heights: number[]): Point[] => heights.map((y, i) => ({ x: i * 10, y }));
const stops: (() => void)[] = [];
afterEach(() => {
	stops.splice(0).forEach((stop) => stop());
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

// #2016
describe('redrawn', () => {
	function chart(curve: readonly Point[] = line(0, 0)) {
		let given = $state.raw({ period: 1, curve });
		let drawn!: { readonly current: readonly Point[] };
		stops.push(
			$effect.root(() => {
				drawn = redrawn(
					() => given.period,
					() => given.curve,
					betweenCurves
				);
			})
		);
		flushSync();
		return {
			height: () => drawn.current.at(-1)!.y,
			give: (period: number, next: readonly Point[]) =>
				flushSync(() => (given = { period, curve: next }))
		};
	}
	const soon = () => new Promise((done) => setTimeout(done, MOTION.redrawMs / 2));

	it('goes from the old period to the new one, through what lies between', async () => {
		const { height, give } = chart();
		give(3, line(0, 100));
		expect(height()).toBe(0);
		await soon();
		expect(height()).toBeGreaterThan(5);
		expect(height()).toBeLessThan(95);
		await vi.waitFor(() => expect(height()).toBe(100));
	});

	it('leaves from where it is when another period is chosen on the way', async () => {
		const { height, give } = chart();
		give(3, line(0, 100));
		await soon();
		const there = height();
		give(6, line(0, 0));
		expect(height()).toBe(there);
		await vi.waitFor(() => expect(height()).toBe(0));
	});

	it('changes at once when only the figures do, and when there was nothing to leave from', () => {
		const { height, give } = chart();
		give(1, line(0, 100));
		expect(height()).toBe(100);
		const empty = chart([]);
		empty.give(3, line(0, 100));
		expect(empty.height()).toBe(100);
	});

	it('changes at once for the arrows, pressed in series', async () => {
		document.body.innerHTML = '<div role="radiogroup"><button>1M</button></div>';
		await userEvent.tab();
		const { height, give } = chart();
		give(3, line(0, 100));
		expect(height()).toBe(100);
	});

	it('changes at once under reduced motion', () => {
		vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
		const { height, give } = chart();
		give(3, line(0, 100));
		expect(height()).toBe(100);
	});
});

describe('betweenCurves', () => {
	it('keeps the corners of both curves, each at its place', () => {
		const at = betweenCurves(line(0, 30, 0), line(10, 10));
		expect(at(0)).toEqual([
			{ x: 0, y: 0 },
			{ x: 10, y: 30 },
			{ x: 20, y: 0 }
		]);
		// Two days wide at first, one at the end: the middle corner has come down and moved in.
		expect(at(1)).toEqual([
			{ x: 0, y: 10 },
			{ x: 5, y: 10 },
			{ x: 10, y: 10 }
		]);
	});

	it('draws one day as it is', () => {
		expect(betweenCurves(line(0, 30), line(7))(0)).toEqual(line(7));
	});
});

describe('betweenRings', () => {
	const two = [
		{ color: 'red', start: 0, share: 0.5 },
		{ color: 'blue', start: 0.5, share: 0.5 }
	];
	const three = [
		{ color: 'green', start: 0, share: 0.2 },
		{ color: 'blue', start: 0.2, share: 0.2 },
		{ color: 'red', start: 0.4, share: 0.6 }
	];

	it.each([
		['more slices', two, three],
		['fewer slices', three, two]
	])('stays whole on the way to %s', (_, from, to) => {
		for (const t of [0, 0.3, 1]) {
			const ring = betweenRings(from, to)(t);
			expect(ring).toHaveLength(3);
			let end = 0;
			for (const { start, share } of ring) {
				expect(start).toBeCloseTo(end);
				end = start + share;
			}
			expect(end).toBeCloseTo(1);
		}
	});
});

describe('a drawn curve', () => {
	it('says its height anywhere, and its ends beyond them', () => {
		const curve = line(0, 30, 10);
		expect([-5, 0, 5, 10, 15, 99].map((x) => heightAt(curve, x))).toEqual([0, 0, 15, 30, 20, 10]);
	});

	it('closes on its floor, and has nothing to fill under one day', () => {
		const curve = line(1, 2);
		expect(pathOf(curve)).toBe('M0,1 L10,2');
		expect(pathOf(curve, floorUnder(curve, 9))).toBe('M0,1 L10,2 L10,9 L0,9 Z');
		expect(pathOf(line(1), floorUnder(line(1), 9))).toBe('');
	});
});
