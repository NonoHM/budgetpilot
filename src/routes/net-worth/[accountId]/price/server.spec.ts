import { error } from '@sveltejs/kit';
import { beforeEach, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';
import { requestEvent } from '$lib/testing/requestEvent';

const sources = vi.hoisted(() => ({
	activeSources: vi.fn(),
	findListings: vi.fn(),
	readQuote: vi.fn()
}));
const positionsCurrency = vi.hoisted(() => vi.fn());
const claimPriceLookup = vi.hoisted(() => vi.fn());
const logWorkRateLimited = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/prices/sources', () => sources);
vi.mock('$lib/server/net-worth/positions', () => ({ positionsCurrency }));
vi.mock('$lib/server/auth/rateLimit', () => ({ claimPriceLookup }));
vi.mock('$lib/server/logging/authn', () => ({ logWorkRateLimited }));

const { POST } = await import('./+server');
const url = 'http://localhost/net-worth/acc/price';
const ask = async (
	fields: Record<string, string>,
	user: { id: string } | null = { id: 'user-a' }
) => {
	const body = new URLSearchParams({ userId: 'user-b', source: 'yahoo', ...fields });
	const request = new Request(url, { method: 'POST', body });
	return POST(requestEvent({ request, params: { accountId: 'acc' }, locals: { user } }) as never);
};
const said = async (fields: Record<string, string>) => (await ask(fields)).json();
const quote = { price: '716.25', currency: 'EUR', day: '2026-12-31' };

beforeEach(() => {
	vi.resetAllMocks();
	sources.activeSources.mockReturnValue(['yahoo']);
	claimPriceLookup.mockResolvedValue(null);
});

it('answers the securities of a code, then the price of the one picked', async () => {
	const listings = [{ code: 'CW8.PA', name: 'Amundi MSCI World', exchange: 'Paris' }];
	sources.findListings.mockResolvedValue({ listings });
	sources.readQuote.mockResolvedValue({ quote });
	expect(await said({ q: ' LU1681043599 ' })).toEqual({ listings });
	expect(await said({ code: 'CW8.PA' })).toEqual({ quote });
	// The code, and nothing else of the member.
	expect(sources.findListings.mock.calls).toEqual([['yahoo', 'LU1681043599']]);
	expect(sources.readQuote.mock.calls).toEqual([['yahoo', 'CW8.PA']]);
	expect(positionsCurrency).toHaveBeenCalledWith('user-a', 'acc');
	expect(claimPriceLookup).toHaveBeenCalledWith('user-a', '203.0.113.1');
});

it('sends nothing for a visitor, another account, no source, or a text that is no code', async () => {
	await expect(ask({ q: 'CW8.PA' }, null)).rejects.toMatchObject({ status: expect.any(Number) });
	expect(await said({ q: 'my savings' })).toEqual({ error: m.price_error_code() });
	expect(await said({})).toEqual({ error: m.price_error_code() });
	sources.activeSources.mockReturnValue([]);
	expect(await said({ q: 'CW8.PA' })).toEqual({ error: m.price_error_off() });
	// Turned on since the window opened, which says that Yahoo receives the code.
	sources.activeSources.mockReturnValue(['eodhd']);
	expect(await said({ q: 'CW8.PA' })).toEqual({ error: m.price_error_changed() });
	sources.activeSources.mockReturnValue(['yahoo']);
	positionsCurrency.mockImplementation(() => error(404, 'gone'));
	await expect(ask({ q: 'CW8.PA' })).rejects.toMatchObject({ status: 404 });
	expect(claimPriceLookup).not.toHaveBeenCalled();
	expect(sources.findListings).not.toHaveBeenCalled();
});

it('stops past the limit, and says so to the log', async () => {
	claimPriceLookup.mockResolvedValue('user');
	expect(await said({ q: 'CW8.PA' })).toEqual({ error: m.price_error_rate_limit() });
	expect(logWorkRateLimited).toHaveBeenCalledWith('PRICE_LOOKUP', 'user', 'user-a');
	expect(sources.findListings).not.toHaveBeenCalled();
});

const source = 'Yahoo Finance';
it.each([
	[{ down: 'limit' }, m.price_error_limit({ source })],
	[{ down: 'refused' }, m.price_error_refused({ source })],
	[{ down: 'network' }, m.price_error_down({ source })],
	[{ issue: 'not_found' }, m.price_error_none({ source })],
	[{ issue: 'currency' }, m.price_error_currency()]
])('says why there is no price: %o', async (answer, message) => {
	sources.readQuote.mockResolvedValue(answer);
	expect(await said({ code: 'CW8.PA' })).toEqual({ error: message });
});

it('says that nothing was found', async () => {
	sources.findListings.mockResolvedValue({ listings: [] });
	expect(await said({ q: 'NOPE' })).toEqual({ error: m.price_error_none({ source }) });
});

it('asks the source the window names when two are on, each with its own words', async () => {
	sources.activeSources.mockReturnValue(['yahoo', 'coingecko']);
	sources.findListings.mockResolvedValue({ listings: [{ code: 'BITCOIN', name: 'Bitcoin' }] });
	await said({ q: 'btc', source: 'coingecko' });
	expect(sources.findListings.mock.calls).toEqual([['coingecko', 'btc']]);
	expect(await said({ q: 'usd coin', source: 'coingecko' })).toEqual({
		error: m.price_error_code_crypto()
	});
});
