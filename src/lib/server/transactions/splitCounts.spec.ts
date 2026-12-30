import { beforeEach, expect, it, vi } from 'vitest';
import { otherRequests } from '$lib/testing/otherRequests';

const db = vi.hoisted(() => ({ prisma: { transaction: { count: vi.fn() } } }));
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

import { countSplitsInScope } from './splitCounts';

beforeEach(() => db.prisma.transaction.count.mockReset());

it('lets another request in between two chunks, and sums them', async () => {
	const { served } = otherRequests();
	const servedBefore: number[] = [];
	db.prisma.transaction.count.mockImplementation(async () => {
		servedBefore.push(served());
		return 2;
	});

	const counts = await countSplitsInScope(
		'user-1',
		{},
		Array.from({ length: 600 }, (_, row) => `tx-${row}`)
	);

	// Two counts per chunk of 250, answered in the same turn.
	expect(servedBefore).toEqual([0, 0, 1, 1, 2, 2]);
	expect(counts).toEqual({ splitCount: 6, unsplitCount: 6 });
});

it('reads only the rows with a part when the size of the scope is known (#1917)', async () => {
	db.prisma.transaction.count.mockResolvedValue(3);

	expect(await countSplitsInScope('user-1', {}, null, { total: 10, hasSplits: true })).toEqual({
		splitCount: 3,
		unsplitCount: 7
	});
	expect(db.prisma.transaction.count).toHaveBeenCalledOnce();
	expect(db.prisma.transaction.count.mock.calls[0][0].where.AND[1]).toEqual({
		splits: { some: {} }
	});
});

it('reads nothing for a member who has never split a transaction (#1917)', async () => {
	expect(await countSplitsInScope('user-1', {}, null, { total: 10, hasSplits: false })).toEqual({
		splitCount: 0,
		unsplitCount: 10
	});
	expect(db.prisma.transaction.count).not.toHaveBeenCalled();
});
