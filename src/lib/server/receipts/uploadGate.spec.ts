import { beforeEach, describe, expect, it, vi } from 'vitest';

const logged = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logged.log
}));

const upload = (bytes: number | null = 1) =>
	new Request('http://localhost/transactions', {
		method: 'POST',
		headers: bytes === null ? {} : { 'content-length': String(bytes) }
	});
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('throughUploadGate', () => {
	let gate: typeof import('./uploadGate').throughUploadGate;
	/** Uploads being received, each held until the test lets it end. */
	let open: { name: string; end: () => void }[];
	const held = (name: string) => () =>
		new Promise<string>((resolve) => open.push({ name, end: () => resolve(name) }));
	const names = () => open.map(({ name }) => name);

	beforeEach(async () => {
		vi.resetModules();
		vi.useRealTimers();
		vi.unstubAllEnvs();
		vi.clearAllMocks();
		open = [];
		({ throughUploadGate: gate } = await import('./uploadGate'));
	});

	it('reads one upload of a member at a time, in order', async () => {
		const first = gate('a', upload(), held('first'));
		const second = gate('a', upload(), held('second'));
		await settled();
		expect(names()).toEqual(['first']);
		open[0].end();
		expect(await first).toBe('first');
		await settled();
		expect(names()).toEqual(['first', 'second']);
		open[1].end();
		expect(await second).toBe('second');
	});

	it('reads four at a time for the whole server', async () => {
		const all = ['a', 'b', 'c', 'd', 'e'].map((member) => gate(member, upload(), held(member)));
		await settled();
		expect(names()).toEqual(['a', 'b', 'c', 'd']);
		open[2].end();
		await settled();
		expect(names()).toEqual(['a', 'b', 'c', 'd', 'e']);
		for (const { end } of open) end();
		expect(await Promise.all(all)).toEqual(['a', 'b', 'c', 'd', 'e']);
	});

	it('gives the place back when an upload fails', async () => {
		for (let index = 0; index < 6; index += 1) {
			await expect(gate('a', upload(), () => Promise.reject(new Error('cut')))).rejects.toThrow('cut'); // prettier-ignore
		}
		expect(await gate('a', upload(), async () => 'next')).toBe('next');
	});

	it('refuses the twenty-first waiting upload of a member, and nobody else', async () => {
		const waiting = Array.from({ length: 20 }, (_, index) => gate('a', upload(), held(`${index}`)));
		const read = vi.fn();
		expect(await gate('a', upload(), read)).toBeNull();
		expect(read).not.toHaveBeenCalled();
		expect(logged.log.mock.calls).toMatchObject([
			[{ event: 'excess_rate_limit_exceeded', attributes: { 'budgetpilot.ratelimit.kind': 'RECEIPT' } }] // prettier-ignore
		]);
		expect(await gate('b', upload(), async () => 'b')).toBe('b');
		for (let index = 0; index < 20; index += 1) {
			await settled();
			open[index].end();
		}
		await Promise.all(waiting);
	});

	it('refuses what goes past twice an account in fifteen minutes, then takes it again', async () => {
		vi.stubEnv('BP_RECEIPTS_MEMBER_QUOTA_MB', '50');
		vi.useFakeTimers({ toFake: ['Date'] });
		const send = (bytes: number | null) => gate('a', upload(bytes), async () => 'read');
		const answers = [];
		// No length said counts as the largest a receipt may be, 20 MB.
		for (const bytes of [60_000_000, null, 20_000_000, 1]) answers.push(await send(bytes));
		expect(answers).toEqual(['read', 'read', 'read', null]);
		vi.advanceTimersByTime(15 * 60 * 1000);
		expect(await send(1)).toBe('read');
	});

	it('counts the files as well as their bytes', async () => {
		let refusedAt = 0;
		while ((await gate('a', upload(1), async () => 'read')) !== null) refusedAt += 1;
		expect(refusedAt).toBe(10_000);
	});
});
