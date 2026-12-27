import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import ReceiptReturn from './ReceiptReturn.svelte';
import '../../routes/layout.css';

const refreshed = vi.hoisted(() => ({ invalidateAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({ invalidateAll: refreshed.invalidateAll, goto: vi.fn() }));

const answer = (result: object) => new Response(JSON.stringify(result));
const ok = () => answer({ type: 'success', status: 200, data: '[{"returned":1},true]' });
const refusal = (reason: string) => () =>
	answer({ type: 'failure', status: 400, data: JSON.stringify([{ returnReason: 1 }, reason]) });

let sent: number[];
function serve(...answers: (() => Response)[]) {
	sent = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_: string, init: RequestInit) => {
			// prettier-ignore
			sent.push(((init.body as FormData).get('receipt') as File).size);
			return (answers.length > 1 ? answers.shift()! : answers[0])();
		})
	);
}
const archive = (...sizes: number[]) => ({
	json: new Blob(['{}']),
	receipts: sizes.map((size) => ({ size, read: async () => new Blob([new Uint8Array(size)]) }))
});

/** `left` is what the page says is still missing once it is read again. */
async function start(missing: number[], left: number[]) {
	const props = (sizes: number[]) => ({
		missing: { sizes, transactionIds: sizes.map((size) => `tx-${size}`) },
		action: '?/returnReceipt'
	});
	const screen = await render(ReceiptReturn, props(missing));
	refreshed.invalidateAll.mockImplementation(async () => {
		await screen.rerender(props(left));
	});
	return screen.component as unknown as {
		send: (from: ReturnType<typeof archive>) => Promise<void>;
	};
}

describe('ReceiptReturn.svelte', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		serve(ok);
	});

	it('shows nothing when no receipt is missing its file', async () => {
		await start([], []);
		expect(document.querySelector('[data-testid=receipts-missing]')).toBeNull();
	});

	it('sends only the files of a missing size, then counts what came back', async () => {
		const receipts = await start([10, 20], []);
		await receipts.send(archive(10, 15, 20));
		expect(sent).toEqual([10, 20]);
		await expect.element(page.getByText(m.receipts_restore_done_many({ count: 2 }))).toBeVisible();
	});

	it('goes on past a file refused for itself, and stops when there is no room or no answer', async () => {
		serve(refusal('damaged'), ok);
		await (await start([10, 20], [10])).send(archive(10, 20));
		expect(sent).toEqual([10, 20]);

		serve(refusal('full'));
		await (await start([10, 20], [10, 20])).send(archive(10, 20));
		expect(sent).toEqual([10]);
		await expect.element(page.getByText(m.receipts_error_full())).toBeVisible();

		serve(refusal('busy'));
		await (await start([10, 20], [10, 20])).send(archive(10, 20));
		expect(sent).toEqual([10]);
		await expect.element(page.getByText(m.receipts_error_busy())).toBeVisible();

		serve(() => new Response('<html>'));
		await (await start([10, 20], [10, 20])).send(archive(10, 20));
		expect(sent).toEqual([10]);
		await expect.element(page.getByText(m.receipts_restore_stopped())).toBeVisible();
	});

	it('never blames the backup for what this server could not do', async () => {
		serve(refusal('storage'));
		await (await start([10, 20], [10, 20])).send(archive(10, 20));
		expect(sent).toEqual([10]);
		await expect.element(page.getByText(m.receipts_restore_stopped())).toBeVisible();

		serve(refusal('damaged'));
		await (await start([10], [10])).send(archive(10));
		await expect
			.element(page.getByText(m.receipts_restore_damaged_one({ count: 1 })))
			.toBeVisible();
	});

	it('says both what came back and what was damaged', async () => {
		serve(refusal('damaged'), ok);
		await (await start([10, 20], [10])).send(archive(10, 20));
		await expect.element(page.getByText(m.receipts_restore_done_one({ count: 1 }))).toBeVisible();
		await expect
			.element(page.getByText(m.receipts_restore_damaged_one({ count: 1 })))
			.toBeVisible();
	});

	it('goes on past a file of the archive that cannot be read', async () => {
		const from = archive(10, 20);
		from.receipts[0].read = async () => Promise.reject(new Error('inflate'));
		await (await start([10, 20], [10])).send(from);
		expect(sent).toEqual([20]);
		await expect
			.element(page.getByText(m.receipts_restore_damaged_one({ count: 1 })))
			.toBeVisible();
	});

	it('leads to the transactions concerned', async () => {
		await start([10, 20], []);
		await expect
			.element(page.getByRole('link', { name: m.receipts_restore_view() }))
			.toHaveAttribute('href', '/transactions?ids=tx-10%2Ctx-20');
	});

	it('says so when the archive holds none of them, and keeps asking', async () => {
		await (await start([10], [10])).send(archive(11));
		await expect.element(page.getByText(m.receipts_restore_none())).toBeVisible();
		await expect
			.element(page.getByText(m.receipts_restore_waiting_one({ count: 1 })))
			.toBeVisible();
	});
});
