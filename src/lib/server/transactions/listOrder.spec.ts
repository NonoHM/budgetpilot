import { beforeEach, describe, expect, it, vi } from 'vitest';
import { otherRequests } from '$lib/testing/otherRequests';

const transaction = vi.hoisted(() => ({ findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() }));
vi.mock('$lib/server/db', () => ({ prisma: { transaction } }));

const { pageIdsByAmount } = await import('./listOrder');

const EUR = { currency: 'EUR', exponent: 2 };

/** Every read asked for, in order: the worked-out rows first, then the four piles. */
const asked = () => transaction.findMany.mock.calls.map(([query]) => query);

/**
 * A page sorted by amount used to read the whole history: 47 s and 3.7 GB for a million rows. The
 * order itself is held on real engines by `listOrder.db-smoke.ts`; here, what is asked of them (#1879).
 */
describe('one page of the list sorted by amount', () => {
	beforeEach(() => {
		transaction.findMany.mockReset().mockResolvedValue([]);
		transaction.count.mockReset().mockResolvedValue(0);
	});

	it.each(['', 'Food'])(
		'reads a page of each pile and no more (category « %s »)',
		async (category) => {
			await pageIdsByAmount('me', { userId: 'me' }, 'asc', EUR, category, { skip: 25, take: 25 });
			const [workedOut, ...piles] = asked();
			expect(piles.map((query) => query.take)).toEqual([50, 50, 50, 50]);
			expect(piles.map((query) => Object.keys(query.orderBy[0])[0])).toEqual(
				Array(4).fill('amountCents')
			);
			// The one read without a bound leaves out the rows the engine can sort.
			const notInBase = { NOT: EUR };
			expect(workedOut.where).toEqual({
				AND: [
					{ userId: 'me' },
					category ? { OR: [notInBase, { splits: { some: {} } }] } : notInBase
				]
			});
		}
	);

	it('leaves to the engine the rows of a deep page that stand before it for sure', async () => {
		// Income stored positive, income negative, expense positive, expense negative.
		for (const rows of [100, 0, 900_000, 50]) transaction.count.mockResolvedValueOnce(rows);
		await pageIdsByAmount('me', { userId: 'me' }, 'asc', EUR, '', { skip: 500_000, take: 25 });
		const [, ...piles] = asked();
		// At most 150 rows of the other piles can come first, so 499,850 of this one do.
		expect(piles[2]).toMatchObject({ skip: 499_850, take: 175 });
	});

	it('lets other requests in between two reads', async () => {
		const others = otherRequests();
		await pageIdsByAmount('me', { userId: 'me' }, 'asc', EUR, '', { skip: 0, take: 25 });
		expect(others.served()).toBeGreaterThanOrEqual(3);
	});
});
