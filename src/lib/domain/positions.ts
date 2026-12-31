import { denominationOf } from './currencies';
import { maxMinorUnits, withoutFractionZeros, type Denomination } from './money';
import { MAX_NET_WORTH_BALANCE_MAJOR } from './netWorth';

/**
 * What an investment account holds (#1460): a quantity and a last price per position, both kept as
 * decimal TEXT, like an exchange rate, so a value is a pure function of what is stored.
 */
export interface Holding {
	quantity: string;
	/** In the account's currency, whatever it was typed in. */
	price: string;
	/** The price as typed, when that was in another currency. Both or neither. */
	quotedPrice?: string | null;
	quotedCurrency?: string | null;
}

export const MAX_POSITION_NAME_LENGTH = 120;
/** Per account, far past what a person holds, so each change reads and writes a bounded list. */
export const MAX_POSITIONS = 500;

interface DecimalRule {
	/** Digits after the separator. */
	decimals: number;
	allowZero: boolean;
}

// Twelve integer digits hold any quantity a balance can value; eighteen decimals are what the
// smallest unit of a cryptocurrency has.
const INTEGER_DIGITS = 12;
export const QUANTITY: DecimalRule = { decimals: 18, allowZero: false };
/** A security can be worth nothing. */
export const UNIT_PRICE: DecimalRule = { decimals: 18, allowZero: true };

/** A quantity or a price as its canonical text, or null: digits, and a dot before the decimals. */
export function parseDecimal(text: string, { decimals, allowZero }: DecimalRule): string | null {
	const match = /^(\d+)(?:\.(\d+))?$/.exec(text.replace(/\s/g, ''));
	if (!match) return null;
	const whole = match[1].replace(/^0+(?=\d)/, '');
	const fraction = match[2] ?? '';
	if (whole.length > INTEGER_DIGITS || fraction.length > decimals) return null;
	const canonical = fraction ? withoutFractionZeros(`${whole}.${fraction}`) : whole;
	return canonical === '0' && !allowZero ? null : canonical;
}

/**
 * The same, as a member types it. A comma is the decimal separator in French only: elsewhere it can
 * group thousands, and 1,234 shares read as 1.234 would be a thousandth of them (`readTypedRate`).
 */
export function readTypedDecimal(text: string, locale: string, rule: DecimalRule): string | null {
	return parseDecimal(locale === 'fr' ? text.replace(',', '.') : text, rule);
}

/** A stored decimal as a field shows it, which `readTypedDecimal` reads back to the same text. */
export function toTypedDecimal(decimal: string, locale: string, minDecimals = 0): string {
	const [whole, fraction = ''] = decimal.split('.');
	const shown = fraction.padEnd(minDecimals, '0');
	return shown ? `${whole}${locale === 'fr' ? ',' : '.'}${shown}` : whole;
}

/** Two rates of one day, each in units per euro: of the currency typed, and of the account's. */
export interface Exchange {
	from: string;
	to: string;
}

/** The rates found, or the currency that has none: the price's, or the account's own. */
export type FoundExchange = Exchange | { missing: string };

export const isExchange = (found: FoundExchange | null | undefined): found is Exchange =>
	!!found && 'from' in found;

/**
 * A price typed in another currency, in the account's: exact, then rounded half up at the last
 * decimal a price has. Null past what a price holds.
 */
export function convertPrice(quoted: string, { from, to }: Exchange): string | null {
	const [each, by, over] = [scaled(quoted), scaled(to), scaled(from)];
	const { decimals } = UNIT_PRICE;
	const product = each.units * by.units * 10n ** BigInt(over.decimals + decimals);
	const divisor = over.units * 10n ** BigInt(each.decimals + by.decimals);
	const digits = ((product * 2n + divisor) / (divisor * 2n)).toString().padStart(decimals + 1, '0');
	return parseDecimal(`${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`, UNIT_PRICE);
}

/** The price a member reads and types back: the one they gave, in the currency they gave it in. */
export function shownPrice(
	{ price, quotedPrice, quotedCurrency }: Holding,
	account: Denomination
): { price: string; denomination: Denomination } {
	const quoted = quotedCurrency ? denominationOf(quotedCurrency) : null;
	return quoted && quotedPrice
		? { price: quotedPrice, denomination: quoted }
		: { price, denomination: account };
}

/** The rate a price was converted at on its day. Null for one in the account's currency, or free. */
export function keptExchange({ price, quotedPrice }: Holding): Exchange | null {
	return quotedPrice && scaled(quotedPrice).units > 0n ? { from: quotedPrice, to: price } : null;
}

/** The figure and the currency a member sees are the ones just said: nothing was typed over them. */
export function isShownPrice(
	held: Holding,
	said: { price: string; currency: string },
	account: Denomination
): boolean {
	const shown = shownPrice(held, account);
	return shown.price === said.price && shown.denomination.currency === said.currency;
}

/**
 * A price as said, in the account's currency. One left as it was shown keeps the value it was given
 * on its day. Null with no rate, never 1:1, and past what a price holds.
 */
export function accountPrice(
	said: { price: string; currency: string },
	account: Denomination,
	exchange?: Exchange | null,
	held?: Holding | null
): string | null {
	if (held && isShownPrice(held, said, account)) return held.price;
	if (said.currency === account.currency) return said.price;
	return exchange ? convertPrice(said.price, exchange) : null;
}

/** Quantity x price in minor units, exact then rounded half up. Null past what a balance holds. */
export function positionValueCents(
	{ quantity, price }: Holding,
	denomination: Denomination
): number | null {
	const [held, each] = [scaled(quantity), scaled(price)];
	const product = held.units * each.units * 10n ** BigInt(denomination.exponent);
	const divisor = 10n ** BigInt(held.decimals + each.decimals);
	return balanceOrNull((product * 2n + divisor) / (divisor * 2n), denomination);
}

/** The balance of the account: the sum of the values its lines show, and its cash. */
export function positionsBalanceCents(
	positions: readonly Holding[],
	cashCents: number,
	denomination: Denomination
): number | null {
	let total = BigInt(cashCents);
	for (const position of positions) {
		const value = positionValueCents(position, denomination);
		if (value === null) return null;
		total += BigInt(value);
	}
	return balanceOrNull(total, denomination);
}

export interface Gain {
	cents: number;
	paidCents: number;
	/** The positions with a total paid, the only ones in the gain, out of all of them. */
	counted: number;
	of: number;
}

/** Value less total paid. Null, never zero, when no position says what was paid. */
export function gainOf(
	positions: readonly (Holding & { paidCents: number | null })[],
	denomination: Denomination
): Gain | null {
	let [valued, paid, counted] = [0n, 0n, 0];
	for (const position of positions) {
		const value = positionValueCents(position, denomination);
		if (position.paidCents === null || value === null) continue;
		valued += BigInt(value);
		paid += BigInt(position.paidCents);
		counted += 1;
	}
	const [cents, paidCents] = [Number(valued - paid), Number(paid)];
	if (counted === 0 || !Number.isSafeInteger(cents) || !Number.isSafeInteger(paidCents))
		return null;
	return { cents, paidCents, counted, of: positions.length };
}

function scaled(decimal: string): { units: bigint; decimals: number } {
	const [whole, fraction = ''] = decimal.split('.');
	return { units: BigInt(whole + fraction), decimals: fraction.length };
}

function balanceOrNull(minorUnits: bigint, denomination: Denomination): number | null {
	const max = BigInt(maxMinorUnits(MAX_NET_WORTH_BALANCE_MAJOR, denomination));
	return minorUnits > max || minorUnits < -max ? null : Number(minorUnits);
}
