import { denominationOf } from './currencies';
import { parseDecimal, UNIT_PRICE } from './positions';

/**
 * Where the price of a position can come from without being typed (#1955). A code belongs to the
 * source it was found in: another one names the same security otherwise, or another security.
 */
export const PRICE_SOURCES = ['yahoo', 'eodhd', 'coingecko'] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];
export const PRICE_SOURCE_NAMES: Record<PriceSource, string> = {
	yahoo: 'Yahoo Finance',
	eodhd: 'EODHD',
	coingecko: 'CoinGecko'
};
/** Cryptocurrencies have a source of their own, on beside the one of securities. */
export const CRYPTO_SOURCE = 'coingecko' satisfies PriceSource;

export const isPriceSource = (value: string | null | undefined): value is PriceSource =>
	(PRICE_SOURCES as readonly string[]).includes(value ?? '');

/** Why a price was not taken: each one is shown to the member, and stays until a price is. */
export const PRICE_ISSUES = ['not_found', 'currency', 'jump', 'rate'] as const;
export type PriceIssue = (typeof PRICE_ISSUES)[number];

/** One security as a source lists it, for the member to pick. */
export interface Listing {
	code: string;
	name: string;
	exchange: string;
}

/** The last price a source has, in a listed currency. */
export interface Quote {
	price: string;
	currency: string;
	/** The day of that price where it is traded, ISO. */
	day: string;
}

/**
 * What may be sent to a source: a code or an ISIN. Not a name with a space, nor an account, card or
 * phone number, whatever separates their digits: past the 12 characters of an ISIN a code has a mark
 * in it, and digits alone are few.
 */
export const isPriceCode = (text: string): boolean => {
	const bare = text.replace(/[.=-]/g, '');
	return (
		text.length <= 24 &&
		/^\^?[A-Za-z0-9]+(?:[.=-][A-Za-z0-9]+)*$/.test(text) &&
		(text.length <= 12 || /[.=-]/.test(text)) &&
		!/^\d{7,}$/.test(bare) &&
		// The start of an IBAN, longer than an ISIN.
		!/^[A-Z]{2}\d{2}[A-Z0-9]{9,}$/i.test(bare)
	);
};

/** One spelling of a code: MariaDB takes two cases for one, a price must not. */
export const asPriceCode = (text: string): string => text.trim().toUpperCase();

/** Prices quoted in a hundredth of a currency, as the sources write them. */
const HUNDREDTHS = new Map([
	['GBp', 'GBP'],
	['GBX', 'GBP'],
	['ZAc', 'ZAR'],
	['ZAC', 'ZAR'],
	['ILA', 'ILS']
]);

/** The listed currency of a price, and how many places its point moves left to be in it. */
export function pricedCurrency(code: string): { currency: string; shift: number } | null {
	const whole = HUNDREDTHS.get(code);
	if (whole) return { currency: whole, shift: 2 };
	return denominationOf(code) ? { currency: code, shift: 0 } : null;
}

/** A price above zero as its canonical text, exact, or null. */
export function decimalOf(value: number, shift = 0): string | null {
	if (!Number.isFinite(value) || value <= 0) return null;
	const [mantissa, exponent] = value.toExponential().split('e');
	const digits = mantissa.replace('.', '');
	const point = 1 + Number(exponent) - shift;
	const text =
		point <= 0
			? `0.${'0'.repeat(-point)}${digits}`
			: digits.length <= point
				? digits.padEnd(point, '0')
				: `${digits.slice(0, point)}.${digits.slice(point)}`;
	return parseDecimal(text, UNIT_PRICE);
}

/**
 * Half as much again as the last price, or a third less: a split, which changes the quantity too, or
 * another unit. The member decides, because the value of the position would be wrong and look right.
 * A coin has no split and such moves are ordinary: five times, up or down.
 */
export function isUnlikelyMove(last: string, next: string, source?: string | null): boolean {
	const [from, to] = [Number(last), Number(next)];
	if (source === CRYPTO_SOURCE) return from > 0 && (to >= from * 5 || to * 5 <= from);
	return from > 0 && (to * 2 >= from * 3 || to * 3 <= from * 2);
}
