import { expect, it, vi } from 'vitest';
import { otherRequests } from '$lib/testing/otherRequests';

const db = vi.hoisted(() => ({ prisma: { transaction: { count: vi.fn() } } }));
vi.mock('$lib/server/db', () => ({ prisma: db.prisma }));

import { countSplitsInScope } from './splitCounts';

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
