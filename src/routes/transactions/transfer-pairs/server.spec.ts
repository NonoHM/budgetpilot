import { beforeEach, expect, it, vi } from 'vitest';
import { requestEvent } from '$lib/testing/requestEvent';

const pairs = vi.hoisted(() => ({ loadTransferProposalView: vi.fn() }));
vi.mock('$lib/server/transactions/transferPairs', () => pairs);

const { GET } = await import('./+server');
const user = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };
const event = (member: typeof user | null) =>
	requestEvent({
		url: new URL('http://localhost/transactions/transfer-pairs?userId=user-b'),
		locals: { user: member }
	}) as never;

beforeEach(() => vi.clearAllMocks());

it('reads for the signed-in member, whatever id the address holds', async () => {
	const answer = { pairs: [], total: 0, ambiguousCount: 0 };
	pairs.loadTransferProposalView.mockResolvedValue(answer);
	expect(await (await GET(event(user))).json()).toEqual(answer);
	expect(pairs.loadTransferProposalView.mock.calls).toEqual([['user-a', { perPage: 3 }]]);
});

it('reads nothing for a visitor', async () => {
	await expect((async () => GET(event(null)))()).rejects.toMatchObject({
		status: expect.any(Number)
	});
	expect(pairs.loadTransferProposalView).not.toHaveBeenCalled();
});
