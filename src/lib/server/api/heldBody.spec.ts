import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heldUntilRead, STALLED_AFTER_MS } from './heldBody';

const leave = vi.fn();
const dropped = vi.fn();

function answer(blocks: number, fails = false) {
	let sent = 0;
	const body = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				if (sent++ < blocks) return controller.enqueue(new Uint8Array([sent]));
				if (fails) throw new Error('disk');
				controller.close();
			},
			cancel: dropped
		},
		{ highWaterMark: 0 }
	);
	return heldUntilRead(new Response(body, { headers: { 'x-kept': 'yes' } }), leave);
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.clearAllMocks();
});
afterEach(() => {
	vi.useRealTimers();
});

describe('heldUntilRead', () => {
	it('leaves once the last block is read, and gives the same answer', async () => {
		const response = answer(3);
		expect(response.headers.get('x-kept')).toBe('yes');
		expect(leave).not.toHaveBeenCalled();
		expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
		await vi.advanceTimersByTimeAsync(STALLED_AFTER_MS * 2);
		expect(leave).toHaveBeenCalledOnce();
	});

	it('leaves when the client goes away', async () => {
		await answer(3).body!.cancel();
		expect(leave).toHaveBeenCalledOnce();
		expect(dropped).toHaveBeenCalledOnce();
	});

	it('leaves once when the client goes away in the middle of a read', async () => {
		const waiting = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) });
		const reader = heldUntilRead(new Response(waiting), leave).body!.getReader();
		const read = reader.read();
		await vi.advanceTimersByTimeAsync(0);
		await reader.cancel();
		expect((await read).done).toBe(true);
		await vi.advanceTimersByTimeAsync(STALLED_AFTER_MS);
		expect(leave).toHaveBeenCalledOnce();
	});

	it('leaves when the file cannot be read to its end', async () => {
		await expect(answer(1, true).arrayBuffer()).rejects.toThrow('disk');
		expect(leave).toHaveBeenCalledOnce();
	});

	it('ends an answer nobody reads any more, from its start or from any block', async () => {
		answer(3);
		await vi.advanceTimersByTimeAsync(STALLED_AFTER_MS);
		expect([leave, dropped].map(({ mock }) => mock.calls.length)).toEqual([1, 1]);

		const reader = answer(3).body!.getReader();
		await vi.advanceTimersByTimeAsync(STALLED_AFTER_MS - 1);
		await reader.read();
		await vi.advanceTimersByTimeAsync(STALLED_AFTER_MS - 1);
		await reader.read();
		expect(leave).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(STALLED_AFTER_MS);
		expect(leave).toHaveBeenCalledTimes(2);
		await expect(reader.read()).rejects.toThrow('stopped reading');
	});

	it('leaves at once when there is nothing to read', () => {
		heldUntilRead(new Response(null), leave);
		expect(leave).toHaveBeenCalledOnce();
	});
});
