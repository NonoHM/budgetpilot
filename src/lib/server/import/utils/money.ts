import { MAX_EXPONENT } from '$lib/domain/currencies';
import { parseMoney } from '$lib/domain/money';

/**
 * Bank statement amount (import profiles: generic, maison, revolut, banque-populaire), read at
 * `exponent` (#1500: the row's currency's; 2, hundredths, when nothing says otherwise). Comma or
 * dot decimal, explicit "+" sign accepted (some exports use it), zero valid (a €0 fee/balance
 * line is legitimate), and deliberately NO upper bound — bank statement amounts are trusted as
 * given, unlike a manual/UI entry. The grammar lives in domain/money.ts, which is the only place
 * that knows an amount is scaled by a power of ten.
 *
 * Before that grammar runs, this door rewrites three bank-export negative shapes that `parseMoney`
 * does not accept on its own (#1285): a Unicode minus (U+2212), accounting parentheses, and a
 * trailing ASCII or Unicode minus. Manual entry keeps the stricter door and is unchanged.
 */
export function parseAmountCents(value: string, exponent: number): number | null {
	return (
		parseMoney(normalizeImportAmountSign(value), { allowPlusSign: true, exponent })?.minorUnits ??
		null
	);
}

/**
 * Whether a cell is an amount, and its sign, at ANY exponent on the ISO 4217 table (#1500): for the
 * detectors that judge a column's shape or direction (sign, debit/credit pair, sign indicator,
 * column proposal) before the row's currency, and so its scale, is known. The integer is scaled by
 * `MAX_EXPONENT` and is never stored: a row's amount is `parseAmountCents` at its own exponent.
 */
export function parseAmountShape(value: string): number | null {
	return parseAmountCents(value, MAX_EXPONENT);
}

/** One separator, one to three digits before it (no leading zero), exactly three after. */
const GROUPING_SHAPE = /^[1-9]\d{0,2}[.,]\d{3}$/;

type Separator = ',' | '.';

/**
 * The separator of a cell that could be a THOUSANDS amount as well as a three-decimal one (#1500):
 * « 1,250 » gives « , ». Null for any other cell. Only a three-decimal currency meets it: at 2 or 0
 * the cell is refused for its digits anyway.
 */
export function groupingSeparator(value: string): Separator | null {
	const bare = bareAmount(value);
	return GROUPING_SHAPE.test(bare) ? (bare.replace(/\d/g, '') as Separator) : null;
}

/**
 * The separator a cell proves marks DECIMALS: one that no thousands grouping can write (« 0,750 »,
 * « 1250,500 », « 12,5 »). Null when the cell proves none. Read over a whole column: it proves WHICH
 * character is the decimal, so in that column the other one is a grouping.
 */
export function provenDecimalSeparator(value: string): Separator | null {
	const bare = bareAmount(value);
	return /^\d+[.,]\d+$/.test(bare) && !GROUPING_SHAPE.test(bare)
		? (bare.replace(/\d/g, '') as Separator)
		: null;
}

/** The digits and separators of a cell, its sign and grouping-free notations stripped. */
function bareAmount(value: string): string {
	return normalizeImportAmountSign(value).replace(/^[-+]/, '');
}

/**
 * Maps bank-statement negative notations onto a leading ASCII hyphen that `parseMoney` already
 * accepts. Contradictory shapes become doubled or mixed signs that `parseMoney` refuses.
 */
function normalizeImportAmountSign(value: string): string {
	// Match parseMoney's whitespace rule so "( 12,00 )" and "12,00 -" are seen as one token.
	let amount = value.trim().replace(/\s/g, '').replaceAll('\u2212', '-');
	if (!amount) return amount;

	if (amount.startsWith('(') && amount.endsWith(')') && amount.length > 2) {
		amount = `-${amount.slice(1, -1)}`;
	}

	if (amount.endsWith('-') && amount.length > 1) {
		amount = `-${amount.slice(0, -1)}`;
	}

	return amount;
}
