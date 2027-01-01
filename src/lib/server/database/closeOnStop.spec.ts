import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabaseOnStop, STOP_LIMIT_MS } from './closeOnStop';

/**
 * #1096: after SIGTERM the open database pool kept the process alive. Measured on the production
 * build: PostgreSQL 9.0 s, MariaDB still running after 20 s, against Docker's 10 s.
 */
function stopWith($disconnect: () => Promise<void>) {
	const exit = vi.fn();
	const proc = Object.assign(new EventEmitter(), { exit });
	closeDatabaseOnStop({ $disconnect }, proc);
	return { proc, exit };
}

describe('closeDatabaseOnStop', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	it('closes the connections once the HTTP server has closed, and not before', () => {
		const disconnect = vi.fn(async () => {});
		const { proc } = stopWith(disconnect);
		expect(disconnect).not.toHaveBeenCalled();

		proc.emit('sveltekit:shutdown', 'SIGTERM');
		expect(disconnect).toHaveBeenCalledOnce();
	});

	it('ends the process when the database does not let go in time', async () => {
		const { proc, exit } = stopWith(() => new Promise(() => {}));
		proc.emit('sveltekit:shutdown', 'SIGTERM');

		await vi.advanceTimersByTimeAsync(STOP_LIMIT_MS - 1);
		expect(exit).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(exit).toHaveBeenCalledExactlyOnceWith(0);
	});

	it('survives a disconnect that fails', async () => {
		const { proc } = stopWith(() => Promise.reject(new Error('gone')));
		proc.emit('sveltekit:shutdown', 'SIGTERM');
		await vi.advanceTimersByTimeAsync(0);
		expect(proc.listenerCount('sveltekit:shutdown')).toBe(0);
	});

	it('listens to no signal, so it never removes the default exit of SIGINT or SIGTERM', () => {
		const { proc } = stopWith(async () => {});
		expect(proc.eventNames()).toEqual(['sveltekit:shutdown']);
	});
});
