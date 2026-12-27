import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlash } from './flash.svelte';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createFlash', () => {
	it('is on for its hold, then off by itself', () => {
		const flash = createFlash(1000);
		expect(flash.on).toBe(false);
		flash.show();
		vi.advanceTimersByTime(999);
		expect(flash.on).toBe(true);
		vi.advanceTimersByTime(2);
		expect(flash.on).toBe(false);
	});

	// A second save inside the first one's hold must not be cut short by the first one's timer.
	it('starts its hold again when shown again', () => {
		const flash = createFlash(1000);
		flash.show();
		vi.advanceTimersByTime(900);
		flash.show();
		vi.advanceTimersByTime(900);
		expect(flash.on).toBe(true);
	});

	it('goes off at once when cleared', () => {
		const flash = createFlash(1000);
		flash.show();
		flash.clear();
		expect(flash.on).toBe(false);
	});
});
