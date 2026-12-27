import { beforeEach, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({ readReceipt: vi.fn() }));
vi.mock('$lib/server/receipts/service', () => service);
vi.mock('$lib/server/db', () => ({ prisma: {} }));
const logged = vi.hoisted(() => ({ log: vi.fn() }));
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logged.log
}));

const { GET } = await import('./+server');

const get = (id: string, user: { id: string } | null = { id: 'user-a' }) =>
	GET({ locals: { user }, params: { id } } as never);
const bytes = new Uint8Array([1, 2, 3]);
const file = () => ({ size: 3, stream: new Blob([bytes]).stream() });

/** Whose receipt it is, is `receipts.db-smoke.ts`'s subject: the service takes the member's id. */
describe('GET /receipts/[id]', () => {
	beforeEach(() => vi.clearAllMocks());

	it('answers a download that no browser opens as a page (v5.0.0-3.2.1)', async () => {
		service.readReceipt.mockResolvedValue({ fileName: 'ticket.png', format: 'png', file: file() });
		const response = await get('receipt-1');
		expect(service.readReceipt).toHaveBeenCalledWith('user-a', 'receipt-1');
		expect(Object.fromEntries(response.headers)).toEqual({
			'content-type': 'image/png',
			'content-length': '3',
			'content-disposition': `attachment; filename="ticket.png"; filename*=UTF-8''ticket.png`,
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'; sandbox",
			'cross-origin-resource-policy': 'same-origin'
		});
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
	});

	it('keeps an accented name and lets no character out of the header (v5.0.0-5.4.2)', async () => {
		service.readReceipt.mockResolvedValue({
			fileName: `reçu "été"\\ 'a'.pdf`,
			format: 'pdf',
			file: file()
		});
		expect((await get('receipt-1')).headers.get('Content-Disposition')).toBe(
			`attachment; filename="re_u __t___ 'a'.pdf"; filename*=UTF-8''re%C3%A7u%20%22%C3%A9t%C3%A9%22%5C%20%27a%27.pdf`
		);
	});

	it("answers 404 and one authz_fail for a receipt that is not the member's", async () => {
		service.readReceipt.mockResolvedValue(null);
		await expect(get('receipt-b')).rejects.toMatchObject({ status: 404 });
		expect(logged.log.mock.calls.map(([{ event }]) => event)).toEqual(['authz_fail']);
	});

	it('answers 404 and no authz_fail when the file is still to be restored', async () => {
		service.readReceipt.mockResolvedValue({ fileName: 'a.png', format: 'png', file: null });
		await expect(get('receipt-1')).rejects.toMatchObject({ status: 404 });
		expect(logged.log).not.toHaveBeenCalled();
	});

	it('reads nothing for someone signed out', async () => {
		await expect(get('receipt-1', null)).rejects.toBeTruthy();
		expect(service.readReceipt).not.toHaveBeenCalled();
	});
});
