import { describe, expect, it } from 'vitest';
import { signedByDirection } from './forecast';

describe('signedByDirection', () => {
	// The text comes raw from a request: a run of spaces inside it must not hold the event loop.
	it('reads a long run of spaces in linear time', () => {
		const text = `1${' '.repeat(80_000)}1`;
		const start = performance.now();
		expect(signedByDirection('expense', text)).toBe(`-${text}`);
		expect(performance.now() - start).toBeLessThan(200);
	});
});
