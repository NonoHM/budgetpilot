import { describe, expect, it } from 'vitest';
import { megabytesDown } from './megabytes';

describe('megabytesDown', () => {
	it.each([
		[20_000_000, 20],
		[9_485_760, 9.4],
		[351_000, 0.3],
		[Infinity, Infinity]
	])('says %d bytes as %d MB, never more than the limit', (bytes, shown) => {
		expect(megabytesDown(bytes)).toBe(shown);
	});
});
