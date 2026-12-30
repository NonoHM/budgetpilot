import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const seams = vi.hoisted(() => ({
	findMany: vi.fn(),
	log: vi.fn(),
	logReset: vi.fn()
}));
vi.mock('$lib/server/db', () => ({
	prisma: {
		securityEvent: { findMany: seams.findMany },
		$transaction: (run: (tx: object) => unknown) =>
			run({ securityEvent: { updateMany: async () => ({ count: 1 }) } })
	}
}));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: seams.log
}));
vi.mock('$lib/server/logging/authn', () => ({
	logPasswordResetOnServer: seams.logReset,
	logTwoFactorResetOnServer: seams.logReset
}));

const { startServerResetLog } = await import('./serverResets');

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// One test: the timer is the module's, started once for the process.
it('looks at start and each minute, and says once that it cannot', async () => {
	const occurredAt = new Date();
	const reset = { id: 'event', userId: 'member', kind: 'password_reset_on_server', occurredAt };
	const minute = () => vi.advanceTimersByTimeAsync(60_000);
	const written = () => [seams.logReset.mock.calls.length, seams.log.mock.calls.length];
	const steps = [];

	seams.findMany.mockResolvedValueOnce([reset]);
	await startServerResetLog();
	steps.push(written());

	seams.findMany.mockRejectedValue(new Error('the database is away'));
	await minute();
	await minute();
	steps.push(written());

	seams.findMany.mockResolvedValue([]).mockResolvedValueOnce([reset]);
	await minute();
	steps.push(written());

	seams.findMany.mockRejectedValue(new Error('away again'));
	await minute();
	steps.push(written());

	expect(steps).toEqual([
		[1, 0],
		[1, 1],
		[2, 1],
		[2, 2]
	]);
	expect(seams.logReset).toHaveBeenCalledWith('member', occurredAt);
	expect(seams.log).toHaveBeenCalledWith({
		event: 'budgetpilot.authn.password_reset_log_failed',
		attributes: { 'error.type': 'Error' }
	});
});
