import { z } from 'zod';
import {
	asPriceCode,
	CRYPTO_SOURCE,
	decimalOf,
	isPriceCode,
	pricedCurrency,
	type Listing,
	type PriceIssue,
	type PriceSource,
	type Quote
} from '$lib/domain/priceSources';
import { isStorableIsoDate } from '$lib/domain/transaction';
import { readChoiceSetting } from '$lib/server/env/readSetting';
import { readBounded } from '$lib/server/net/boundedBody';
import { OperatorFacingError } from '$lib/server/operatorFacingError';
import { fetchWithRedirectGuard } from '$lib/server/net/redirectGuard';

/**
 * THE ONE PATH TO THE PRICE SOURCES (#1955). Off until an administrator picks one, then asked only
 * for the positions a member gave a code (owner ruling, 2026-12-31: Yahoo's terms forbid automated
 * reading without its agreement, so it is offered with that said, never on by itself).
 *
 * - Three fixed public hosts, https only, on the first request and on every redirect hop.
 * - A source receives codes and this server's address. Never a quantity, an amount, a name, a
 *   member or a cookie.
 * - Its answer is bounded, read field by field, and reaches storage only through `decimalOf`.
 * - Neither a code nor an address is ever logged: a code says what a member holds, and the address of
 *   EODHD carries its key.
 */

const HOSTS: Record<PriceSource, string> = {
	yahoo: 'query1.finance.yahoo.com',
	eodhd: 'eodhd.com',
	coingecko: 'api.coingecko.com'
};
/** How many codes one request holds. */
export const CODES_PER_REQUEST: Record<PriceSource, number> = {
	yahoo: 1,
	eodhd: 1,
	coingecko: 100
};
/** CoinGecko is asked in one currency, the one of the published rates: any other goes through them. */
const CRYPTO_CURRENCY = 'EUR';
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024;
const MAX_LISTINGS = 5;
const MAX_NAME = 120;

export type SourceFailure = 'network' | 'status' | 'limit' | 'refused' | 'unreadable';
/** The source gave no answer: nothing is known of the code, and it is asked again later. */
type Down = { down: SourceFailure };
type Answer = { quote: Quote } | { issue: PriceIssue };
export type QuoteAnswer = Answer | Down;
/** Of each code asked for, in one go. */
export type QuotesAnswer = { answers: Map<string, Answer> } | Down;
export type ListingAnswer = { listings: Listing[] } | Down;

interface AskOptions {
	env?: NodeJS.ProcessEnv;
	/** Injectable for tests: the automated suite never reaches a source. */
	fetchImpl?: typeof fetch;
}

export const eodhdKey = (env: NodeJS.ProcessEnv = process.env) =>
	env.BP_EODHD_API_KEY?.trim() || null;

/** The sources in force: one of securities at most, and the one of cryptocurrencies. */
export function activeSources(env: NodeJS.ProcessEnv = process.env): PriceSource[] {
	const on: PriceSource[] = [];
	const picked = readChoiceSetting('BP_SECURITY_PRICES', env);
	if (picked === 'yahoo' || (picked === 'eodhd' && eodhdKey(env))) on.push(picked);
	if (readChoiceSetting('BP_CRYPTO_PRICES', env) === CRYPTO_SOURCE) on.push(CRYPTO_SOURCE);
	return on;
}

/** Boot check: an unknown value stops the start, and so does EODHD with no key to ask it with. */
export function assertSecurityPricesConfigured(): void {
	if (readChoiceSetting('BP_SECURITY_PRICES') === 'eodhd' && !eodhdKey()) {
		throw new OperatorFacingError(
			'BP_SECURITY_PRICES=eodhd needs BP_EODHD_API_KEY, the API token of an EODHD account. Set it, or remove BP_SECURITY_PRICES.'
		);
	}
}

/** Boot check: an unknown value stops the start. The key is optional. */
export function assertCryptoPricesConfigured(): void {
	readChoiceSetting('BP_CRYPTO_PRICES');
}

const text = z.string().optional().catch(undefined);
const number = z.number().optional().catch(undefined);
const yahooChart = z.object({
	chart: z.object({
		result: z
			.array(
				z.object({
					meta: z.object({
						symbol: text,
						currency: text,
						regularMarketPrice: number,
						regularMarketTime: number,
						gmtoffset: number
					})
				})
			)
			.nullable()
	})
});
const yahooSearch = z.object({
	quotes: z.array(z.object({ symbol: text, longname: text, shortname: text, exchDisp: text }))
});
const eodhdSearch = z.array(
	z.object({
		Code: text,
		Exchange: text,
		Name: text,
		Currency: text,
		previousClose: number,
		previousCloseDate: text
	})
);

const coinPrices = z.record(z.string(), z.object({ eur: number, last_updated_at: number }));
const coinSearch = z.object({ coins: z.array(z.object({ id: text, name: text, symbol: text })) });

/** The last price of each code, or why it has none. Never throws. */
export async function readQuotes(
	source: PriceSource,
	codes: readonly string[],
	options: AskOptions = {}
): Promise<QuotesAnswer> {
	const answers = new Map<string, Answer>();
	if (source === CRYPTO_SOURCE) {
		const ids = codes.filter(isPriceCode).map(coinId);
		const params = {
			ids: ids.join(),
			vs_currencies: CRYPTO_CURRENCY.toLowerCase(),
			include_last_updated_at: 'true'
		};
		const answer = await coinGecko('/api/v3/simple/price', params, coinPrices, options);
		if ('down' in answer) return answer;
		const read = new Map(Object.entries(answer.read ?? {}));
		for (const code of codes) {
			const { eur, last_updated_at: at } = read.get(coinId(code)) ?? {};
			answers.set(code, quoted(eur, CRYPTO_CURRENCY, at === undefined ? undefined : dayAt(at)));
		}
		return { answers };
	}
	for (const code of codes) {
		const answer = await readQuote(source, code, options);
		if ('down' in answer) return answer;
		answers.set(code, answer);
	}
	return { answers };
}

/** Its last price, or why there is none. Never throws. */
export async function readQuote(
	source: PriceSource,
	code: string,
	options: AskOptions = {}
): Promise<QuoteAnswer> {
	if (!isPriceCode(code)) return { issue: 'not_found' };
	if (source === CRYPTO_SOURCE) {
		const read = await readQuotes(source, [code], options);
		return 'down' in read ? read : read.answers.get(code)!;
	}
	if (source === 'yahoo') {
		const path = `/v8/finance/chart/${encodeURIComponent(code)}`;
		const answer = await ask(source, path, { range: '1d', interval: '1d' }, yahooChart, options);
		if ('down' in answer) return answer;
		const meta = answer.read?.chart.result?.[0]?.meta;
		if (!meta || meta.symbol?.toUpperCase() !== code.toUpperCase()) return { issue: 'not_found' };
		const { regularMarketPrice: price, regularMarketTime: time, gmtoffset = 0 } = meta;
		return quoted(price, meta.currency, time === undefined ? undefined : dayAt(time + gmtoffset));
	}
	const [, ticker, exchange] = /^(.+)\.([^.]+)$/.exec(code) ?? [];
	if (!ticker) return { issue: 'not_found' };
	const answer = await eodhd(ticker, { exchange, limit: '50' }, options);
	if ('down' in answer) return answer;
	const listed = answer.read?.find((row) => eodhdCode(row)?.toUpperCase() === code.toUpperCase());
	if (!listed) return { issue: 'not_found' };
	return quoted(listed.previousClose, listed.Currency, listed.previousCloseDate);
}

/** The securities a code or an ISIN names, for a member to pick. Never throws. */
export async function findListings(
	source: PriceSource,
	query: string,
	options: AskOptions = {}
): Promise<ListingAnswer> {
	if (!isPriceCode(query)) return { listings: [] };
	let found: { code?: string; name?: string; exchange?: string }[];
	if (source === 'yahoo') {
		const params = { q: query, quotesCount: '10', newsCount: '0' };
		const answer = await ask(source, '/v1/finance/search', params, yahooSearch, options);
		if ('down' in answer) return answer;
		found = (answer.read?.quotes ?? []).map((row) => ({
			code: row.symbol,
			name: row.longname ?? row.shortname,
			exchange: row.exchDisp
		}));
	} else if (source === CRYPTO_SOURCE) {
		const answer = await coinGecko('/api/v3/search', { query }, coinSearch, options);
		if ('down' in answer) return answer;
		found = (answer.read?.coins ?? [])
			// Asked for in lower case: another spelling would be another coin, or none.
			.filter(({ id }) => id && id === coinId(id))
			.map(({ id, name, symbol }) => ({ code: id, name, exchange: symbol }));
	} else {
		const answer = await eodhd(query, { limit: '10' }, options);
		if ('down' in answer) return answer;
		found = (answer.read ?? []).map((row) => ({
			code: eodhdCode(row),
			name: row.Name,
			exchange: row.Exchange
		}));
	}
	const listings = found.flatMap(({ code, name, exchange }) =>
		code && isPriceCode(code)
			? [
					{
						code: asPriceCode(code),
						name: (name || code).slice(0, MAX_NAME),
						exchange: (exchange ?? '').slice(0, 40)
					}
				]
			: []
	);
	return { listings: listings.slice(0, MAX_LISTINGS) };
}

const eodhdCode = ({ Code, Exchange }: { Code?: string; Exchange?: string }) =>
	Code && Exchange ? `${Code}.${Exchange}` : undefined;

/** Its search gives the price, the day and the currency at once, for one call of the daily twenty. */
function eodhd(query: string, params: Record<string, string>, options: AskOptions) {
	const api_token = eodhdKey(options.env);
	if (!api_token) return { down: 'refused' } as const;
	const path = `/api/search/${encodeURIComponent(query)}`;
	return ask('eodhd', path, { ...params, fmt: 'json', api_token }, eodhdSearch, options);
}

/** Codes are stored in capitals, CoinGecko writes them small. */
const coinId = (code: string) => code.toLowerCase();

/** The key is optional, and goes in a header: more requests a minute, nothing else. */
function coinGecko<T>(
	path: string,
	params: Record<string, string>,
	shape: z.ZodType<T>,
	options: AskOptions
) {
	const key = (options.env ?? process.env).BP_COINGECKO_API_KEY?.trim();
	const headers = key ? { 'x-cg-demo-api-key': key } : undefined;
	return ask(CRYPTO_SOURCE, path, params, shape, options, headers);
}

/** The local day of a moment in seconds, already moved to the time of its exchange. */
function dayAt(seconds: number): string | undefined {
	const at = new Date(seconds * 1000);
	return Number.isNaN(at.getTime()) ? undefined : at.toISOString().slice(0, 10);
}

function quoted(
	value: number | undefined,
	currency: string | undefined,
	day: string | undefined
): { quote: Quote } | { issue: PriceIssue } {
	const unit = pricedCurrency(currency ?? '');
	const price = value === undefined ? null : decimalOf(value, unit?.shift);
	if (price === null || !day || !isStorableIsoDate(day)) return { issue: 'not_found' };
	return unit ? { quote: { price, currency: unit.currency, day } } : { issue: 'currency' };
}

/** One request. `read` is null for a code the source says it does not know. */
async function ask<T>(
	source: PriceSource,
	path: string,
	params: Record<string, string>,
	shape: z.ZodType<T>,
	{ fetchImpl }: AskOptions,
	headers?: Record<string, string>
): Promise<{ read: T | null } | Down> {
	let body: Buffer | null;
	try {
		const response = await fetchWithRedirectGuard(
			`https://${HOSTS[source]}${path}?${new URLSearchParams(params)}`,
			{
				method: 'GET',
				...(headers && { headers }),
				signal: AbortSignal.timeout(TIMEOUT_MS),
				credentials: 'omit'
			},
			{
				fetchImpl,
				upstream: 'price_source',
				isRedirectTargetAllowed: (target) =>
					target.protocol === 'https:' && target.host === HOSTS[source]
			}
		);
		if (!response.ok) {
			await response.body?.cancel();
			if (response.status === 404) return { read: null };
			if (response.status === 402 || response.status === 429) return { down: 'limit' };
			if (response.status === 401 || response.status === 403) return { down: 'refused' };
			return { down: 'status' };
		}
		body = await readBounded(response, MAX_BYTES);
	} catch {
		return { down: 'network' };
	}
	try {
		return { read: shape.parse(JSON.parse(body!.toString('utf8'))) };
	} catch {
		return { down: 'unreadable' };
	}
}
