import { beforeEach, expect, it, vi } from 'vitest';
import { requestEvent } from '$lib/testing/requestEvent';

const scopes = vi.hoisted(() => ({ resolveTransactionScope: vi.fn() }));
const selection = vi.hoisted(() => ({ listSelectable: vi.fn() }));
vi.mock('$lib/server/transactions/scope', () => scopes);
vi.mock('$lib/server/transactions/selection', () => selection);

const { GET } = await import('./+server');
const user = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };
const url = new URL('http://localhost/transactions/selection?q=shop&userId=user-b');
const event = (member: typeof user | null) =>
	requestEvent({ url, locals: { user: member } }) as never;

beforeEach(() => vi.clearAllMocks());

it("answers the rows of the list's own filter, for the signed-in member", async () => {
	const rows = [{ id: 'transaction-1', amountCents: -100, currency: 'EUR', exponent: 2 }];
	const scope = { kind: 'sql' };
	scopes.resolveTransactionScope.mockResolvedValue(scope);
	selection.listSelectable.mockResolvedValue(rows);
	expect(await (await GET(event(user))).json()).toEqual({ rows });
	expect(scopes.resolveTransactionScope).toHaveBeenCalledWith('user-a', url);
	expect(selection.listSelectable).toHaveBeenCalledWith(scope);
});

it('answers nothing for a filter that cannot be read, never the whole list', async () => {
	scopes.resolveTransactionScope.mockResolvedValue({ kind: 'invalid' });
	expect(await (await GET(event(user))).json()).toEqual({ rows: [] });
	expect(selection.listSelectable).not.toHaveBeenCalled();
});

it('reads nothing for a visitor', async () => {
	await expect((async () => GET(event(null)))()).rejects.toMatchObject({
		status: expect.any(Number)
	});
	expect(scopes.resolveTransactionScope).not.toHaveBeenCalled();
});
