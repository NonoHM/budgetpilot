import { afterEach, describe, expect, it, vi } from 'vitest';
import { STALLED_AFTER_MS } from '$lib/server/api/heldBody';
import { textStream } from './textStream';

afterEach(() => void vi.useRealTimers());

describe('textStream', () => {
	it('gives back the whole text, accents included', async () => {
		const pieces = Array.from({ length: 30_000 }, (_, i) => `é${i}\n`);
		const read = await new Response(textStream(pieces)).text();
		expect(read === pieces.join('')).toBe(true);
	});

	it('is an empty answer for no text', async () => {
		expect(await new Response(textStream([])).text()).toBe('');
	});

	it('writes only what is asked for, lets the server breathe, and stops on a cancel', async () => {
		let written = 0;
		let closed = false;
		const endless = (function* () {
			try {
				for (;;) {
					written += 1;
					yield 'x'.repeat(1024);
				}
			} finally {
				closed = true;
			}
		})();
		const reader = textStream(endless).getReader();
		let turns = 0;
		const other = setInterval(() => (turns += 1), 0);
		for (let block = 0; block < 50; block++) await reader.read();
		clearInterval(other);
		// 50 taken and one ready, 64 pieces each.
		expect(written).toBeLessThanOrEqual(52 * 64);
		expect(turns).toBeGreaterThan(0);
		await reader.cancel();
		expect(closed).toBe(true);
	});

	it('lets go of the rows of a client that stops reading', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		let closed = false;
		const rows = (function* () {
			try {
				for (;;) yield 'x'.repeat(100_000);
			} finally {
				closed = true;
			}
		})();
		const reader = textStream(rows).getReader();
		await reader.read();
		vi.advanceTimersByTime(STALLED_AFTER_MS - 1);
		expect(closed).toBe(false);
		vi.advanceTimersByTime(1);
		await expect(reader.read()).rejects.toThrow('stopped reading');
		expect(closed).toBe(true);
	});

	it('breaks the download when a row cannot be written, never ends it early', async () => {
		const broken = (function* () {
			yield 'x'.repeat(100_000);
			throw new Error('unreadable row');
		})();
		await expect(new Response(textStream(broken)).text()).rejects.toThrow('unreadable row');
	});
});
