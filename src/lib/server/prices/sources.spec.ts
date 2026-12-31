import { describe, expect, it, vi } from 'vitest';
import { activeSources, findListings, readQuote, readQuotes } from './sources';

// The shapes both sources really answered or document, with only the fields that are read.
const chart = (meta: object) => ({ chart: { result: [{ meta }], error: null } });
const FUND = {
	currency: 'EUR',
	symbol: 'CW8.PA',
	regularMarketPrice: 716.25,
	regularMarketTime: 1798719119,
	gmtoffset: 3600
};
const LISTED = {
	Code: 'CW8',
	Exchange: 'PA',
	Name: 'Amundi MSCI World',
	Currency: 'EUR',
	previousClose: 719.69,
	previousCloseDate: '2026-12-30'
};

const answering = (body: unknown, status = 200) =>
	vi.fn<typeof fetch>(
		async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
	);
const env = { BP_SECURITY_PRICES: 'eodhd', BP_EODHD_API_KEY: 'not-a-real-key' };
const asked = (fetchImpl: ReturnType<typeof answering>) => String(fetchImpl.mock.calls[0]?.[0]);

describe('which source is on', () => {
	it('none until an administrator picks one, and EODHD only with its key', () => {
		expect(activeSources({})).toEqual([]);
		expect(activeSources({ BP_SECURITY_PRICES: 'yahoo' })).toEqual(['yahoo']);
		expect(activeSources({ BP_SECURITY_PRICES: 'eodhd' })).toEqual([]);
		expect(activeSources(env)).toEqual(['eodhd']);
	});

	it('CoinGecko beside it or alone, with no key', () => {
		expect(activeSources({ BP_CRYPTO_PRICES: 'coingecko' })).toEqual(['coingecko']);
		expect(activeSources({ BP_CRYPTO_PRICES: 'coingecko', BP_SECURITY_PRICES: 'yahoo' })).toEqual([
			'yahoo',
			'coingecko'
		]);
	});
});

describe('the last price', () => {
	it('of Yahoo, on the day it has where it is traded', async () => {
		const fetchImpl = answering(chart(FUND));
		expect(await readQuote('yahoo', 'CW8.PA', { fetchImpl })).toEqual({
			quote: { price: '716.25', currency: 'EUR', day: '2026-12-31' }
		});
		expect(asked(fetchImpl)).toBe(
			'https://query1.finance.yahoo.com/v8/finance/chart/CW8.PA?range=1d&interval=1d'
		);
		// 23:30 UTC is the next day in Tokyo.
		const tokyo = { ...FUND, regularMarketTime: Date.UTC(2026, 11, 30, 23, 30) / 1000 };
		const night = answering(chart({ ...tokyo, gmtoffset: 32_400 }));
		expect(await readQuote('yahoo', 'CW8.PA', { fetchImpl: night })).toMatchObject({
			quote: { day: '2026-12-31' }
		});
	});

	it('of EODHD, asked by its code on its exchange', async () => {
		const fetchImpl = answering([{ ...LISTED, Exchange: 'XETRA', previousClose: 1 }, LISTED]);
		expect(await readQuote('eodhd', 'CW8.PA', { env, fetchImpl })).toEqual({
			quote: { price: '719.69', currency: 'EUR', day: '2026-12-30' }
		});
		expect(asked(fetchImpl)).toBe(
			'https://eodhd.com/api/search/CW8?exchange=PA&limit=50&fmt=json&api_token=not-a-real-key'
		);
	});

	it('in pence is told in pounds', async () => {
		const pence = { ...FUND, symbol: 'VOD.L', currency: 'GBp', regularMarketPrice: 126.45 };
		expect(await readQuote('yahoo', 'VOD.L', { fetchImpl: answering(chart(pence)) })).toMatchObject(
			{ quote: { price: '1.2645', currency: 'GBP' } }
		);
	});

	it.each([
		['another security', { ...FUND, symbol: 'MSFT' }, 'not_found'],
		['no price', { ...FUND, regularMarketPrice: undefined }, 'not_found'],
		['a price of zero', { ...FUND, regularMarketPrice: 0 }, 'not_found'],
		['a price that is no number', { ...FUND, regularMarketPrice: '716' }, 'not_found'],
		['no day', { ...FUND, regularMarketTime: undefined }, 'not_found'],
		['a day past the calendar', { ...FUND, regularMarketTime: 1e300 }, 'not_found'],
		['an unknown currency', { ...FUND, currency: 'XQZ' }, 'currency']
	])('is refused with %s', async (_, meta, issue) => {
		const fetchImpl = answering(chart(meta));
		expect(await readQuote('yahoo', 'CW8.PA', { fetchImpl })).toEqual({ issue });
	});

	it('tells a code nobody knows from a source that does not answer', async () => {
		const read = (body: unknown, status: number) =>
			readQuote('yahoo', 'CW8.PA', { fetchImpl: answering(body, status) });
		expect(await read({ chart: { result: null, error: {} } }, 404)).toEqual({ issue: 'not_found' });
		expect(await read('Too Many Requests', 429)).toEqual({ down: 'limit' });
		expect(await read('', 402)).toEqual({ down: 'limit' });
		expect(await read('', 401)).toEqual({ down: 'refused' });
		expect(await read('', 503)).toEqual({ down: 'status' });
		expect(await read('<html>', 200)).toEqual({ down: 'unreadable' });
		expect(await read('9'.repeat(1_100_000), 200)).toEqual({ down: 'unreadable' });
		const cut = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('cut'));
		expect(await readQuote('yahoo', 'CW8.PA', { fetchImpl: cut })).toEqual({ down: 'network' });
	});

	it('is never asked elsewhere: not by a redirect, not by a code', async () => {
		const away = vi.fn<typeof fetch>(
			async () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/' } })
		);
		expect(await readQuote('yahoo', 'CW8.PA', { fetchImpl: away })).toEqual({ down: 'network' });
		expect(away).toHaveBeenCalledTimes(1);
		const fetchImpl = answering(chart(FUND));
		expect(await readQuote('yahoo', '../../v7', { fetchImpl })).toEqual({ issue: 'not_found' });
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('is asked with nothing but the code: no cookie, no body, a time limit', async () => {
		const fetchImpl = answering(chart(FUND));
		await readQuote('yahoo', 'CW8.PA', { fetchImpl });
		const init = fetchImpl.mock.calls[0]![1]!;
		expect(Object.keys(init).sort()).toEqual(['credentials', 'method', 'redirect', 'signal']);
		expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'manual' });
	});
});

describe('the securities found', () => {
	it('by an ISIN, in Yahoo, five at most', async () => {
		const quote = { symbol: 'CW8.PA', longname: 'Amundi MSCI World', exchDisp: 'Paris' };
		const fetchImpl = answering({
			quotes: [
				quote,
				{ symbol: 'NO SPACE', longname: 'x' },
				{ symbol: 'ABC', shortname: 'Short' },
				{ index: 'no symbol' },
				...Array.from({ length: 6 }, (_, i) => ({ symbol: `S${i}` }))
			]
		});
		const found = await findListings('yahoo', 'LU1681043599', { fetchImpl });
		expect(found).toEqual({
			listings: [
				{ code: 'CW8.PA', name: 'Amundi MSCI World', exchange: 'Paris' },
				{ code: 'ABC', name: 'Short', exchange: '' },
				{ code: 'S0', name: 'S0', exchange: '' },
				{ code: 'S1', name: 'S1', exchange: '' },
				{ code: 'S2', name: 'S2', exchange: '' }
			]
		});
		expect(asked(fetchImpl)).toBe(
			'https://query1.finance.yahoo.com/v1/finance/search?q=LU1681043599&quotesCount=10&newsCount=0'
		);
	});

	it('in EODHD, and none is an answer', async () => {
		expect(await findListings('eodhd', 'CW8', { env, fetchImpl: answering([LISTED]) })).toEqual({
			listings: [{ code: 'CW8.PA', name: 'Amundi MSCI World', exchange: 'PA' }]
		});
		expect(await findListings('eodhd', 'CW8', { env, fetchImpl: answering([]) })).toEqual({
			listings: []
		});
	});

	it('never sends a name', async () => {
		const fetchImpl = answering({ quotes: [] });
		expect(await findListings('yahoo', 'PEA de Julie', { fetchImpl })).toEqual({ listings: [] });
		expect(fetchImpl).not.toHaveBeenCalled();
	});
});

describe('CoinGecko', () => {
	const prices = {
		bitcoin: { eur: 48010, last_updated_at: 1798720003 },
		'shiba-inu': { eur: 6.63e-6, last_updated_at: 1798720003 },
		// Its answer for a coin no longer traded.
		gone: {}
	};
	const day = '2026-12-31';

	it('gives the prices of many in one request, in euros, and says which have none', async () => {
		const fetchImpl = answering(prices);
		const codes = ['BITCOIN', 'SHIBA-INU', 'GONE', 'UNKNOWN'];
		expect(await readQuotes('coingecko', codes, { env: {}, fetchImpl })).toEqual({
			answers: new Map<string, unknown>([
				['BITCOIN', { quote: { price: '48010', currency: 'EUR', day } }],
				['SHIBA-INU', { quote: { price: '0.00000663', currency: 'EUR', day } }],
				['GONE', { issue: 'not_found' }],
				['UNKNOWN', { issue: 'not_found' }]
			])
		});
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(asked(fetchImpl)).toBe(
			'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin%2Cshiba-inu%2Cgone%2Cunknown&vs_currencies=eur&include_last_updated_at=true'
		);
	});

	it('gets the key in a header, never in the address, and works without one', async () => {
		const fetchImpl = answering(prices);
		const quote = { price: '48010', currency: 'EUR', day };
		const keyed = { BP_COINGECKO_API_KEY: ' not-a-real-key ' };
		expect(await readQuote('coingecko', 'BITCOIN', { env: keyed, fetchImpl })).toEqual({ quote });
		expect(await readQuote('coingecko', 'BITCOIN', { env: {}, fetchImpl })).toEqual({ quote });
		const [[url, init], [, bare]] = fetchImpl.mock.calls;
		expect(url).not.toContain('not-a-real-key');
		expect(init!.headers).toEqual({ 'x-cg-demo-api-key': 'not-a-real-key' });
		expect(bare).not.toHaveProperty('headers');
	});

	it('finds a coin by its symbol, and leaves one it could not ask for again', async () => {
		const fetchImpl = answering({
			coins: [
				{ id: 'bitcoin', name: 'Bitcoin', symbol: 'BTC' },
				{ id: 'Bitcoin-Fake', name: 'Bitcoin Fake', symbol: 'BTC' },
				{ id: 'with_mark', name: 'Marked', symbol: 'BTC' }
			]
		});
		expect(await findListings('coingecko', 'btc', { env: {}, fetchImpl })).toEqual({
			listings: [{ code: 'BITCOIN', name: 'Bitcoin', exchange: 'BTC' }]
		});
		expect(asked(fetchImpl)).toBe('https://api.coingecko.com/api/v3/search?query=btc');
	});

	it('that does not answer leaves every code unknown', async () => {
		const read = (body: unknown, status: number) =>
			readQuotes('coingecko', ['BITCOIN'], { env: {}, fetchImpl: answering(body, status) });
		expect(await read('', 429)).toEqual({ down: 'limit' });
		expect(await read([], 200)).toEqual({ down: 'unreadable' });
	});
});
