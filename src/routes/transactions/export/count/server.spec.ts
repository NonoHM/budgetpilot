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
});

describe('GET /transactions/export/count', () => {
	it('counts the rows of the period and the account, for this member only', async () => {
		const response = await read('?from=2026-01-01&to=2026-12-31&account=account-1');
		expect(await response.json()).toEqual({ count: 42 });
		const { where } = db.prisma.transaction.count.mock.calls[0][0];
		expect([where.userId, where.accountId]).toEqual(['user-a', 'account-1']);
	});

	it('counts what a search matches, not what SQL alone returns', async () => {
		db.prisma.transaction.findMany.mockResolvedValueOnce([
			{ id: 'b', label: 'Épicerie' },
			{ id: 'a', label: 'Loyer' }
		]);
		expect(await (await read('?q=epicerie')).json()).toEqual({ count: 1 });
	});

	it('refuses a period that is not one', async () => {
		await expect(read('?from=2026-99-99&to=2026-12-31')).rejects.toMatchObject({ status: 400 });
		expect(db.prisma.transaction.count).not.toHaveBeenCalled();
	});

	it('sends a signed-out visitor to the login page', async () => {
		await expect(read('', null)).rejects.toMatchObject({ status: 303 });
	});
});
