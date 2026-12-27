import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TickField, { FOLD_RADIUS, FOLD_SLOPE, foldAt } from './TickField.svelte';
import '../../../routes/layout.css';

const nextFrames = () =>
	new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

function move(pointerType: string) {
	window.dispatchEvent(new PointerEvent('pointermove', { clientX: 50, clientY: 50, pointerType }));
}

afterEach(() => vi.restoreAllMocks());

describe('foldAt', () => {
	it('leaves a tick flat at the edge of the pointer’s reach', () => {
		expect(foldAt(FOLD_RADIUS, 0)).toBe(0);
		expect(foldAt(FOLD_RADIUS - 20, 0)).not.toBe(0);
	});

	it('folds the two sides of the pointer opposite ways', () => {
		expect(foldAt(40, 0)).toBeLessThan(0);
		expect(foldAt(-40, 0)).toBeCloseTo(-foldAt(40, 0));
	});

	it('never passes the slope', () => {
		const angles = Array.from({ length: 200 }, (_, dx) => Math.abs(foldAt(dx, 0)));
		expect(Math.max(...angles)).toBeLessThanOrEqual(FOLD_SLOPE);
		expect(Math.max(...angles)).toBeGreaterThan(FOLD_SLOPE * 0.8);
	});
});

describe('TickField', () => {
	const field = async () => (await render(TickField)).container.querySelector('canvas')!;

	it('answers the mouse', async () => {
		const canvas = await field();
		move('mouse');
		await nextFrames();
		expect(canvas.dataset.live).toBe('true');
		// The CSS ground is off once live, so an empty canvas would leave the page bare.
		const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
		expect(data.some((channel) => channel > 0)).toBe(true);
	});

	it('ignores a finger', async () => {
		const canvas = await field();
		move('touch');
		await nextFrames();
		expect(canvas.dataset.live).toBe('false');
	});

	it('ignores the mouse when less motion is asked for', async () => {
		vi.spyOn(window, 'matchMedia').mockImplementation(
			(query) => ({ matches: query.includes('reduce') }) as MediaQueryList
		);
		const canvas = await field();
		move('mouse');
		await nextFrames();
		expect(canvas.dataset.live).toBe('false');
	});

	// A listener left behind reads a canvas that is gone, and throws on every mouse move after.
	it('stops listening once the page is left', async () => {
		const { unmount } = await render(TickField);
		await unmount();
		const failed = vi.fn((event: ErrorEvent) => event.preventDefault());
		window.addEventListener('error', failed);
		move('mouse');
		window.removeEventListener('error', failed);
		expect(failed).not.toHaveBeenCalled();
	});
});
