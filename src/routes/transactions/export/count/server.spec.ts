import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestEvent } from '$lib/testing/requestEvent';

const db = vi.hoisted(() => ({
	prisma: { transaction: { count: vi.fn(), findMany: vi.fn() } }
}));
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

const { GET } = await import('./+server');
const testUser = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };

const read = (query: string, user: typeof testUser | null = testUser) =>
	GET(
		requestEvent({
			url: new URL(`http://localhost/transactions/export/count${query}`),
			locals: { user }
		}) as never
	);

beforeEach(() => {
	vi.clearAllMocks();
	db.prisma.transaction.count.mockResolvedValue(42);
	db.prisma.transaction.findMany.mockResolvedValue([]);
});

describe('GET /transactions/export/count', () => {
	it('counts the rows of the period and the account, for this member only', async () => {
		const response = await read('?from=2026-01-01&to=2026-12-31&account=account-1');
		expect(await response.json()).toEqual({
			count: 42,
			elsewhere: 0,
			receipts: { count: 0, photos: 0, heic: 0, bytes: 0 }
		});
		const { where } = db.prisma.transaction.count.mock.calls[0][0];
		expect([where.userId, where.accountId]).toEqual(['user-a', 'account-1']);
	});

	it('counts no row on a regular expression, and reads only the rows with a receipt', async () => {
		const response = await read('?q=epicerie&qMode=regex');
		expect(await response.json()).toEqual({
			count: null,
			elsewhere: 0,
			receipts: { count: 0, photos: 0, heic: 0, bytes: 0 }
		});
		expect(db.prisma.transaction.count).not.toHaveBeenCalled();
		for (const [{ where }] of db.prisma.transaction.findMany.mock.calls)
			expect(where.AND).toEqual([
				expect.objectContaining({ userId: 'user-a' }),
				{ receipts: { some: {} } }
			]);
		expect(db.prisma.transaction.findMany).toHaveBeenCalledOnce();
	});

	it('counts the rows of a plain search', async () => {
		expect(await (await read('?q=Epicerie')).json()).toMatchObject({ count: 42 });
		expect(db.prisma.transaction.count).toHaveBeenCalledExactlyOnceWith({
			where: { userId: 'user-a', labelFolded: { contains: 'epicerie' } }
		});
	});

	it('refuses a period that is not one', async () => {
		await expect(read('?from=2026-99-99&to=2026-12-31')).rejects.toMatchObject({ status: 400 });
		expect(db.prisma.transaction.count).not.toHaveBeenCalled();
	});

	it('sends a signed-out visitor to the login page', async () => {
		await expect(read('', null)).rejects.toMatchObject({ status: 303 });
	});
});
