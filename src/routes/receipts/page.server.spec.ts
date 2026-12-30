import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';

const service = vi.hoisted(() => ({
	keepReceipt: vi.fn(),
	deleteReceipt: vi.fn(),
	listWaitingReceipts: vi.fn(async () => ({ total: 0, receipts: [] }))
}));
vi.mock('$lib/server/receipts/service', () => service);
const proposals = vi.hoisted(() => ({ proposeTransactions: vi.fn() }));
vi.mock('$lib/server/receipts/proposals', () => proposals);
vi.mock('$lib/server/db', () => ({ prisma: {} }));
const logged = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logged.log
}));

const { load, actions } = await import('./+page.server');

const lines = () =>
	logged.log.mock.calls.map(([{ event, attributes }]) => [
		event,
		attributes['budgetpilot.data.operation'] ?? attributes['budgetpilot.authz.reference']
	]);
const file = (bytes = 3) => new File([new Uint8Array(bytes)], 'ticket.png');

function post(
	action: 'keep' | 'delete' | 'propose',
	fields: Record<string, string | File>,
	id = 'user-a'
) {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	const request = new Request('http://localhost/receipts', { method: 'POST', body });
	return actions[action]!({ locals: { user: { id } }, request } as never);
}
const shown = async (search: string) => {
	service.listWaitingReceipts.mockClear();
	const url = new URL(`http://localhost/receipts${search}`);
	await load({ locals: { user: { id: 'user-a' } }, url } as never);
	return service.listWaitingReceipts.mock.calls[0];
};

/** Whose receipt it is, is `receipts.db-smoke.ts`'s subject: the service takes the member's id. */
describe('/receipts (#1759)', () => {
	beforeEach(() => vi.clearAllMocks());

	it("lists the member's own, a page at a time, whatever the address asks", async () => {
		expect(await shown('')).toEqual(['user-a', 50]);
		expect(await shown('?show=100')).toEqual(['user-a', 100]);
		for (const odd of ['-1', '0', 'x', '1.5', 'NaN']) {
			expect(await shown(`?show=${odd}`)).toEqual(['user-a', 50]);
		}
		for (const huge of ['1e9', 'Infinity']) {
			expect(await shown(`?show=${huge}`)).toEqual(['user-a', 5000]);
		}
	});

	it('keeps a file for the signed-in member, whatever the form says about the member', async () => {
		service.keepReceipt.mockResolvedValue({ ok: true, id: 'receipt-1' });
		expect(await post('keep', { userId: 'user-b', receipt: file() })).toEqual({
			receiptKept: 'receipt-1'
		});
		expect(service.keepReceipt).toHaveBeenCalledWith('user-a', {
			name: 'ticket.png',
			bytes: new Uint8Array(3)
		});
		expect(lines()).toEqual([['sensitive_create', 'keep_receipt']]);
	});

	it('refuses a file over the limit without reading it, a field that is no file, and what the service refuses', async () => {
		service.keepReceipt.mockResolvedValue({ ok: false, reason: 'full' });
		expect([
			await post('keep', { receipt: file(10_000_001) }),
			await post('keep', { receipt: 'text' })
		]).toMatchObject([
			{ status: 400, data: { receiptError: m.receipts_error_too_large({ max: 10 }) } },
			{ status: 400, data: { receiptError: m.receipts_error_damaged() } }
		]);
		expect(service.keepReceipt).not.toHaveBeenCalled();
		expect(await post('keep', { receipt: file() })).toMatchObject({
			status: 400,
			data: { receiptError: m.receipts_error_full() }
		});
		expect(lines()).toEqual([]);
	});

	it('refuses a member who sends too much, before reading the form', async () => {
		const formData = vi.fn();
		const headers = { get: () => String(3_000_000_000) };
		const send = (request: object) =>
			actions.keep!({ locals: { user: { id: 'user-loop' } }, request } as never);
		await send({ headers, formData: async () => new FormData() });
		expect(await send({ headers, formData })).toMatchObject({ status: 429 });
		expect(formData).not.toHaveBeenCalled();
	});

	it('proposes transactions to the signed-in member for an amount, and says when it is none', async () => {
		const found = { id: 'transaction-1' };
		proposals.proposeTransactions
			.mockResolvedValueOnce({ ok: true, transactions: [found] })
			.mockResolvedValueOnce({ ok: false, reason: 'amount' });
		expect([
			await post('propose', { userId: 'user-b', receiptId: 'receipt-1', amount: '12,50' }),
			await post('propose', { receiptId: 'receipt-1', amount: 'abc' })
		]).toMatchObject([
			{ proposed: [found] },
			{ status: 400, data: { receiptError: m.dashboard_error_invalid_amount() } }
		]);
		expect(proposals.proposeTransactions.mock.calls).toEqual([
			['user-a', 'receipt-1', '12,50'],
			['user-a', 'receipt-1', 'abc']
		]);
		expect(lines()).toEqual([]);
	});

	it('proposes nothing for a receipt that is not there, and logs the reference', async () => {
		proposals.proposeTransactions.mockResolvedValue({ ok: false, reason: 'gone' });
		expect([
			await post('propose', { receiptId: 'receipt-foreign' }),
			await post('propose', {})
		]).toMatchObject([{ status: 404 }, { status: 404 }]);
		expect(proposals.proposeTransactions).toHaveBeenCalledTimes(1);
		expect(lines()).toEqual([
			['authz_fail', 'receipt'],
			['authz_fail', 'receipt']
		]);
	});

	it('deletes one and logs it, or answers 404 and logs the reference', async () => {
		service.deleteReceipt.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
		expect(await post('delete', { receiptId: 'receipt-1' })).toEqual({ receiptDeleted: true });
		expect(await post('delete', { receiptId: 'receipt-foreign' })).toMatchObject({ status: 404 });
		expect(service.deleteReceipt).toHaveBeenLastCalledWith('user-a', 'receipt-foreign');
		expect(lines()).toEqual([
			['sensitive_delete', 'delete_receipt'],
			['authz_fail', 'receipt']
		]);
	});
});
