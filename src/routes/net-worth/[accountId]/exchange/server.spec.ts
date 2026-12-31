import { error } from '@sveltejs/kit';
import { beforeEach, expect, it, vi } from 'vitest';
import { requestEvent } from '$lib/testing/requestEvent';

const fetchExchange = vi.hoisted(() => vi.fn());
const positionsCurrency = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/money/exchange', () => ({ fetchExchange }));
vi.mock('$lib/server/net-worth/positions', () => ({ positionsCurrency }));

const { GET } = await import('./+server');
const EUR = { currency: 'EUR', exponent: 2 };
const ask = async (currency: string, user: { id: string } | null = { id: 'user-a' }) =>
	GET(
		requestEvent({
			url: new URL(`http://localhost/net-worth/acc/exchange?currency=${currency}&userId=user-b`),
			params: { accountId: 'acc' },
			locals: { user }
		}) as never
	);

beforeEach(() => {
	vi.resetAllMocks();
	positionsCurrency.mockResolvedValue(EUR);
});

it('answers the rates for the account of the signed-in member', async () => {
	fetchExchange.mockResolvedValue({ from: '1.25', to: '1' });
	expect(await (await ask('USD')).json()).toEqual({ from: '1.25', to: '1' });
	expect(positionsCurrency.mock.calls).toEqual([['user-a', 'acc']]);
	expect(fetchExchange.mock.calls).toEqual([['user-a', 'USD', EUR]]);
});

it('answers the currency that has none', async () => {
	fetchExchange.mockResolvedValue({ missing: 'TWD' });
	expect(await (await ask('TWD')).json()).toEqual({ missing: 'TWD' });
});

it('asks no one for a currency that is none, another account, or a visitor', async () => {
	await expect(ask('NOPE')).rejects.toMatchObject({ status: 400 });
	await expect(ask('EUR')).rejects.toMatchObject({ status: 400 });
	await expect(ask('USD', null)).rejects.toMatchObject({ status: expect.any(Number) });
	positionsCurrency.mockImplementation(() => error(404, 'gone'));
	await expect(ask('USD')).rejects.toMatchObject({ status: 404 });
	expect(fetchExchange).not.toHaveBeenCalled();
});
