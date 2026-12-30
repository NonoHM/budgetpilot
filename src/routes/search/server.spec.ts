import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestEvent } from '$lib/testing/requestEvent';

const search = vi.hoisted(() => ({ searchableNames: vi.fn(), searchTransactions: vi.fn() }));
vi.mock('$lib/server/search/search', () => search);
const policy = vi.hoisted(() => ({ isApiOn: vi.fn() }));
vi.mock('$lib/server/auth/accessTokenPolicy', () => policy);

const names = await import('./+server');
const transactions = await import('./transactions/+server');
const user = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };
const event = (path: string, member: typeof user | null = user) =>
	requestEvent({ url: new URL(`http://localhost${path}`), locals: { user: member } }) as never;

beforeEach(() => {
	vi.clearAllMocks();
	search.searchableNames.mockResolvedValue({ categories: [], accounts: [], tags: [] });
	search.searchTransactions.mockResolvedValue({ rows: [], more: false });
});

describe('the general search', () => {
	it('reads for the signed-in member, whatever id the address holds', async () => {
		await names.GET(event('/search?userId=user-b'));
		await transactions.GET(event('/search/transactions?q=caf%C3%A9&userId=user-b'));
		expect(search.searchableNames).toHaveBeenCalledWith('user-a');
		const [member, url] = search.searchTransactions.mock.calls[0];
		expect([member, url.searchParams.get('q')]).toEqual(['user-a', 'café']);
		expect(search.searchTransactions.mock.calls[0][2]).toBeInstanceOf(AbortSignal);
	});

	it.each([true, false])('says whether the API page exists here: %s', async (on) => {
		policy.isApiOn.mockReturnValue(on);
		expect(await (await names.GET(event('/search'))).json()).toMatchObject({ api: on });
	});

	it.each([names, transactions])('reads nothing for a visitor', async ({ GET }) => {
		await expect((async () => GET(event('/search', null)))()).rejects.toMatchObject({
			status: expect.any(Number)
		});
		expect(search.searchableNames).not.toHaveBeenCalled();
		expect(search.searchTransactions).not.toHaveBeenCalled();
	});
});
