/**
 * The one place in this application that knows an amount is scaled by a power of ten.
 *
 * ## Why this is a module and not a helper
 *
 * Before it, sixteen sites across thirteen files divided or multiplied by a literal `100`, four
 * regexes accepted a literal one-or-two fraction digits, and two of those refused a third digit in
 * OPPOSITE directions (one threw and aborted a whole account fetch, the other filtered the row out
 * silently). This paragraph used to end "none of that is wrong today, because every stored amount
 * is a euro at exponent 2", and name the day an amount would carry its own exponent as a future
 * one. That day was the migration after this module landed: every money-bearing row now carries a
 * `currency` and an `exponent` column. All twenty three sites would be wrong now, which is why this
 * module had to come first.
 *
 * The deletion test says the same thing from the other side: delete this module and the exponent
 * reappears at every call site rather than the complexity vanishing.
 *
 * ## What it owns
 *
 * The exponent, every power-of-ten scaling, the grammar of an accepted amount, the fraction digits
 * handed to `Intl`, and the decimal separator of an editable field. Nothing else.
 *
 * ## What it does not own, deliberately
 *
 * **Aggregation.** Adding two integers of one currency is exact and needs no exponent, so sums stay
 * where they are rather than moving behind an interface that would add nothing.
 *
 * **Policy on an AMOUNT.** A malformed amount comes back as `null` and the caller decides whether
 * that is a refusal, a filtered row or an abort, which is how two callers can keep two different
 * reactions to one grammar.
 *
 * This used to read "nothing here throws", and that is no longer true: `money()` throws on a
 * malformed CURRENCY CODE. The distinction is deliberate rather than an erosion. An amount is
 * user input and being wrong about one is ordinary, so the caller decides. A currency code that
 * is not three letters cannot be rendered by any formatter at all, so there is no `null` a caller
 * could usefully do anything with, and letting it through means a `RangeError` from inside `Intl`
 * on whichever screen reaches the row first. See `isValidCurrencyCode`.
 *
 * **Rounding at the inbound door.** More fraction digits than the exponent is REFUSED, never
 * rounded, and the prior art is why it is stated as a refusal rather than left implicit: Firefly
 * III stores a per-currency precision and does not validate it on write, so a JPY amount of
 * `100.55` is storable there. **A per-row precision with no gate on the write path records a lie
 * rather than a value**, and the gate has to be the parser because it is the only place that sees
 * the text.
 *
 * **A number, from the machine door.** `toDecimalString` returns a string, and the convenience of
 * returning a number will be proposed eventually. Actual Budget took it, and its CSV export carries
 * a pinned test asserting that `-2500` minor units export as `-25` rather than `-25.00`: the
 * trailing zeros are gone, the precision is gone with them, and a test now holds it that way. **A
 * machine door that returns a number is not a machine door.**
 *
 * **Conversion between currencies.** Refused by omission and by design: a budget counts only its
 * own currency. That single refusal is what removes the rounding-mode question from this file.
 *
 * **The locale.** It belongs to the request, so every door that needs one takes it as an argument
 * and this file imports nothing. That is not tidiness: `server/naming/report.ts` runs under Node's
 * type stripping from `scripts/normalize-names.mjs`, outside Vite, where a `$lib` specifier does
 * not resolve. A default of `getLocale()` here cost a container build to find, because no local
 * gate runs that script. A module with no imports can be read by anything that can read a file.
 *
 * See `docs/audits/2026-08-21-stored-forms-design.md`, Part B, for the stored form this interface
 * is shaped around, and for why the exponent is stored per amount rather than derived from the
 * currency code.
 */

/**
 * An amount, in the shape it is stored in: an integer of minor units, the currency that integer is
 * denominated in, and the exponent that says what the integer means.
 *
 * The exponent is a property OF THE AMOUNT AS WRITTEN, not of the currency as it stands today. It
 * records how to read this integer, which is what keeps an old row readable when a published list
 * changes or a code is withdrawn.
 */
export interface Money {
	readonly minorUnits: number;
	readonly currency: string;
	readonly exponent: number;
}

/**
 * The denomination this application gives a row when nothing else names one.
 *
 * This docstring used to say these were "what every amount in the database is today, and the only
 * two constants a future migration has to replace with a column read". That migration has now
 * happened: every money-bearing row carries its own `currency` and `exponent`, so these are no
 * longer a description of the stored data. They are the APPLICATION's default, and the only place
 * it has a name. There is deliberately no database default (see prisma/schema.prisma), so a write
 * path that does not state a denomination fails rather than silently becoming euros.
 *
 * Exported so a call site that constructs a `Money` from a bare integer says which assumption it
 * is making, greppably, instead of the assumption being invisible.
 */
export const DEFAULT_CURRENCY = 'EUR';
export const DEFAULT_EXPONENT = 2;

/**
 * The same pair, shaped for a Prisma `data` object: `{ ...DEFAULT_DENOMINATION }`.
 *
 * One name rather than two loose fields, because the two are meaningless apart: a currency with no
 * exponent beside it is the ambiguity this whole design exists to prevent, and a spread makes
 * "somebody forgot the exponent" unwriteable rather than merely discouraged.
 */
export const DEFAULT_DENOMINATION = {
	currency: DEFAULT_CURRENCY,
	exponent: DEFAULT_EXPONENT
} as const;

/**
 * What a money row is denominated in: the ISO 4217 code and the power of ten its integer is
 * scaled by (#1451). Always the PAIR: a code alone cannot say whether 1000 is ten euros or a
 * thousand yen, and two rows are one unit only when both halves match (`sameDenomination`).
 */
export interface Denomination {
	readonly currency: string;
	readonly exponent: number;
}

/** Whether two rows are in one unit and may be added. The one comparison every total makes. */
export function sameDenomination(a: Denomination, b: Denomination): boolean {
	return a.currency === b.currency && a.exponent === b.exponent;
}

/**
 * A bound stated in MAJOR units, as the minor-unit ceiling for `denomination`. One million euros
 * and one million yen are both « one million »; their integers differ by the exponent.
 */
export function maxMinorUnits(majorUnits: number, denomination: Denomination): number {
	return majorUnits * 10 ** denomination.exponent;
}

/**
 * The same value at another exponent, or null when it is not exactly representable there (#1500):
 * 120050 hundredths of a yen have no whole-yen equivalent, and a rounded one would store a figure
 * the source never said. Also null past `Number.MAX_SAFE_INTEGER`, where the integer stops being exact.
 */
export function rescaleMinorUnits(minorUnits: number, from: number, to: number): number | null {
	if (to >= from) {
		const scaled = minorUnits * 10 ** (to - from);
		return Number.isSafeInteger(scaled) ? scaled : null;
	}
	const divisor = 10 ** (from - to);
	return minorUnits % divisor === 0 ? minorUnits / divisor : null;
}

/**
 * Builds an amount from an integer of minor units.
 *
 * The two defaults are the whole of the euro assumption in this application. When a row carries its
 * own currency and exponent, a call site becomes `money(row.amountCents, row.currency, row.exponent)`
 * and nothing else about it changes.
 */
/**
 * ISO 4217's own shape: exactly three uppercase ASCII letters.
 *
 * A literal, never `new RegExp`: `injection-sinks.spec.ts` holds the repository to zero constructed
 * patterns in production code.
 */
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

/**
 * Whether a string is a code any formatter can render. NOT whether the code exists.
 *
 * The two questions are deliberately separate. Whether a code is KNOWN would need a list, and this
 * design refuses to consult one at read time: an unknown-but-well-formed code (`ZZZ`, a crypto
 * ticker) renders as itself and is stored honestly. Whether a code is WELL FORMED is answered by
 * ISO 4217's own grammar and has to be, because `Intl.NumberFormat` raises a `RangeError` on
 * anything else. MEASURED: `AB`, `ABCD`, `''`, `ABC DEF` and `<script>` all throw; `ZZZ` and `BTC`
 * do not.
 *
 * That RangeError is why this is a validation concern and not a formatting preference. A malformed
 * code reaching a money column takes down every screen that renders the row, the failure persists
 * because it is stored, and the user cannot repair it through a UI that will not render. So the
 * grammar is checked where untrusted input crosses into the application (server/backup/schema.ts
 * validates an uploaded file against it) and again here, where a `Money` is built.
 */
export function isValidCurrencyCode(value: string): boolean {
	return CURRENCY_CODE_PATTERN.test(value);
}

export function money(
	minorUnits: number,
	currency: string = DEFAULT_CURRENCY,
	exponent: number = DEFAULT_EXPONENT
): Money {
	// Loud, in one place, and at construction. The alternative is a `RangeError: Invalid currency
	// code` thrown from inside `Intl` on whichever screen renders the row first, which names
	// neither the row nor the column and reads as a rendering bug rather than as bad data.
	if (!isValidCurrencyCode(currency)) {
		throw new Error(
			`${currency} is not a well-formed ISO 4217 currency code (three uppercase letters). ` +
				'No formatter can render an amount denominated in it.'
		);
	}
	return { minorUnits, currency, exponent };
}

export interface ParseMoneyOptions {
	/** The currency the resulting amount is denominated in. Defaults to the stored default. */
	currency?: string;
	/** How many fraction digits the text may carry, and the scale of the result. Default 2. */
	exponent?: number;
	/** Whether "0" is a valid amount. Default true (the loosest historical behaviour). */
	allowZero?: boolean;
	/** Whether a leading "+" sign is accepted (e.g. "+42.90"). Default false. */
	allowPlusSign?: boolean;
	/** Lower bound (inclusive) on the resulting signed value. Undefined = no lower bound. */
	minMinorUnits?: number;
	/** Upper bound (inclusive) on the absolute value. Undefined = no upper bound. */
	maxAbsMinorUnits?: number;
	/**
	 * Enables thousands-separator normalization ("1.234,56", "1,234.56", or "1.234" meaning one
	 * thousand two hundred thirty-four) ahead of the decimal-separator normalization. Default
	 * false: the plain "replace a single comma with a dot" behaviour of the simpler callers is
	 * preserved unless a caller opts in.
	 *
	 * **The ambiguity this option carries is exponent-dependent, which is why it is opt-in.** A lone
	 * separator followed by exactly `exponent` digits reads as the decimal point, and anything else
	 * reads as grouping. At exponent 2 that makes "1.234" one thousand two hundred thirty-four. At
	 * exponent 3 the same string is one and 234 thousandths. Both readings are defensible and no
	 * rule can satisfy both, so the module states which one it takes rather than leaving four
	 * regexes to disagree about it. A separator that is neither (« 1.5 » at exponent 0, « 1.2345 »
	 * at exponent 2: a group that is not three digits) is refused, never read as grouping.
	 */
	allowThousandsSeparator?: boolean;
	/**
	 * Rejects a result outside `Number.isSafeInteger`. Only the manual-entry and net-worth callers
	 * checked this historically; the import parser never did (it has no upper bound at all, by
	 * design, for bank statement amounts), so it stays opt-in rather than becoming a shared default.
	 */
	requireSafeInteger?: boolean;
}

/**
 * Normalizes both European conventions ("1.234,56" dot-thousands/comma-decimal and "1,234.56"
 * comma-thousands/dot-decimal) plus a lone grouping separator with no decimal part down to a single
 * '.' decimal separator.
 *
 * `exponent` decides where the line falls: a lone separator followed by at most that many digits is
 * the decimal point, and anything else is grouping. See `allowThousandsSeparator`.
 */
function normalizeThousands(trimmed: string, exponent: number): string {
	const hasComma = trimmed.includes(',');
	const hasDot = trimmed.includes('.');

	if (hasComma && hasDot) {
		const decimalIsComma = trimmed.lastIndexOf(',') > trimmed.lastIndexOf('.');
		const [grouping, decimal] = decimalIsComma ? ['.', ','] : [',', '.'];
		const integer = trimmed.slice(0, trimmed.lastIndexOf(decimal));
		// Returned as typed when the grouping is malformed, so the pattern below refuses it.
		if (!isGrouped(integer, grouping)) return trimmed;
		return trimmed.split(grouping).join('').replace(decimal, '.');
	}
	if (hasComma || hasDot) {
		const separator = hasComma ? ',' : '.';
		const parts = trimmed.split(separator);
		const isDecimal = exponent > 0 && parts.length === 2 && parts[1].length <= exponent;
		if (isDecimal) return trimmed.replace(separator, '.');
		// Neither a decimal nor a grouping (« 1.5 » yen, « 1.2345 » euros): returned as typed, so
		// the fraction rule below refuses it rather than a digit being silently multiplied.
		return isGrouped(trimmed, separator) ? parts.join('') : trimmed;
	}
	return trimmed;
}

/**
 * A first group with no leading zero, then groups of exactly three digits: « 1.234.567 »,
 * « 1234,567 ». « 0,500 » and « .234 » are not groupings: read as one, half a euro became 500.
 */
function isGrouped(integer: string, separator: string): boolean {
	const [first, ...rest] = integer.split(separator);
	return /^[+-]?[1-9]\d*$/.test(first) && rest.every((group) => group.length === 3);
}

/**
 * The shape of an amount, with the fraction captured but NOT counted.
 *
 * Two literals rather than one pattern built per exponent, because
 * `src/lib/server/security/injection-sinks.spec.ts` holds this repository to zero `new RegExp` in
 * production code: a pattern assembled from a string is the only place an unescaped metacharacter
 * has to be misread, and an invariant with no exceptions is worth more than the one saved line.
 *
 * Counting the fraction digits in code rather than in the pattern is also the clearer half. The
 * literal `\d{1,2}` that used to sit in four separate files said "two" four times without ever
 * saying why; `fraction.length > exponent` says the rule.
 */
const AMOUNT_PATTERN = /^[+-]?\d+(?:\.(\d+))?$/;
const NO_PLUS_AMOUNT_PATTERN = /^-?\d+(?:\.(\d+))?$/;

/**
 * The inbound door: free text plus a currency and an exponent becomes an amount, or nothing.
 *
 * Returns null on any malformed or out-of-bounds AMOUNT. It can still throw, on one input and only
 * one: a `currency` option that is not a well-formed ISO 4217 code, because the `Money` it returns
 * is built through `money()`. Every caller today passes a default or a code from a stored row, so
 * this is a contract statement rather than a live hazard. More fraction digits than
 * the exponent allows is a refusal rather than a rounding: rounding at the door would decide, in
 * this file, a question that belongs to whoever owns the data.
 */
export function parseMoney(value: string, options: ParseMoneyOptions = {}): Money | null {
	const {
		currency = DEFAULT_CURRENCY,
		exponent = DEFAULT_EXPONENT,
		allowZero = true,
		allowPlusSign = false,
		minMinorUnits,
		maxAbsMinorUnits,
		allowThousandsSeparator = false,
		requireSafeInteger = false
	} = options;

	const trimmed = value.trim().replace(/\s/g, '');
	if (!trimmed) return null;

	const normalized = allowThousandsSeparator
		? normalizeThousands(trimmed, exponent)
		: trimmed.replace(',', '.');

	const match = (allowPlusSign ? AMOUNT_PATTERN : NO_PLUS_AMOUNT_PATTERN).exec(normalized);
	if (!match) return null;

	// More fraction digits than the exponent is a REFUSAL, never a rounding. At exponent 0 that
	// refuses any fraction at all, which is right: a currency with no minor unit has no place to
	// put one, and silently dropping it would invent a precision the amount never had.
	const fraction = match[1] ?? '';
	if (fraction.length > exponent) return null;

	const sign = normalized.startsWith('-') ? -1 : 1;
	const major = normalized.replace(/^[+-]/, '').split('.')[0];
	const scale = 10 ** exponent;
	const minorUnits = sign * (Number(major) * scale + Number(fraction.padEnd(exponent, '0') || '0'));

	if (requireSafeInteger && !Number.isSafeInteger(minorUnits)) return null;
	if (!allowZero && minorUnits === 0) return null;
	if (minMinorUnits !== undefined && minorUnits < minMinorUnits) return null;
	if (maxAbsMinorUnits !== undefined && Math.abs(minorUnits) > maxAbsMinorUnits) return null;

	return money(minorUnits, currency, exponent);
}

export interface FormatMoneyOptions {
	/** Required, never defaulted: the locale belongs to the request, not to this module. */
	locale: string;
	/** Passed straight to `Intl.NumberFormat`. Default 'auto': a minus on negatives, nothing else. */
	signDisplay?: Intl.NumberFormatOptions['signDisplay'];
	/**
	 * Overrides the fraction digits `Intl` would take from the currency. The one caller that needs
	 * it rounds a forecast range to the whole unit, where a trailing ",00" would assert a precision
	 * the observation does not have.
	 */
	maximumFractionDigits?: number;
	/** « 200 M HUF »: for a chart axis with no room for the zeros, never for an amount someone owes. */
	compact?: boolean;
}

/** Building a formatter costs far more than using it, and a page writes thousands of amounts in a
 *  few shapes: one each, kept (#1907). Capped, since a restored file may name any currency. */
const humanFormatters = new Map<string, Intl.NumberFormat>();
export const MAX_FORMATTERS = 200;

function humanFormatter(amount: Money, options: FormatMoneyOptions): Intl.NumberFormat {
	const { locale, signDisplay = 'auto', maximumFractionDigits, compact = false } = options;
	const { currency, exponent } = amount;
	const shape = [locale, currency, exponent, signDisplay, maximumFractionDigits, compact].join('|');
	const known = humanFormatters.get(shape);
	if (known) return known;
	const formatter = new Intl.NumberFormat(locale, {
		style: 'currency',
		currency,
		signDisplay,
		...(compact ? { notation: 'compact' as const } : {}),
		// An explicit override wins, and it travels ALONE: a minimum of 2 beside a maximum of 0 is a
		// RangeError, not a rounded number, so the minimum is left to ICU to derive in that case.
		...(maximumFractionDigits === undefined
			? { minimumFractionDigits: exponent, maximumFractionDigits: exponent }
			: { maximumFractionDigits })
	});
	if (humanFormatters.size >= MAX_FORMATTERS) humanFormatters.clear();
	humanFormatters.set(shape, formatter);
	return formatter;
}

/**
 * The outbound human door: an amount and a locale become the string a reader sees.
 *
 * **The fraction digits are the amount's stored exponent, and that DELIBERATELY overrides the
 * locale data.** `Intl` formats from CLDR, which is a deliberately divergent derivative of ISO 4217
 * and disagrees with it on fifteen current codes, lower every time: AFN, ALL, COP, HUF, IDR, IRR,
 * KPW, LAK, LBP, MGA, MMK, SOS, SYP and YER are ISO 2 against CLDR 0, and IQD is ISO 3 against CLDR
 * 0, a factor of a thousand. Letting CLDR decide means a row stored as 123,45 HUF renders as 123,
 * which is a number on screen that is not the number in storage. This repository spent a release
 * removing that class, so the stored precision wins.
 *
 * A caller may still override with `maximumFractionDigits`, and one does: a forecast range rounds
 * to the whole unit because a trailing ",00" would assert a precision the observation lacks. That
 * is a caller saying what it means, which is different from a locale deciding it by default.
 *
 * The scaling is separate and was never negotiable: the formatter this replaces divided by a
 * literal 100 whatever the currency, so an exponent-0 amount displayed a hundred times too small.
 */
export function formatMoney(amount: Money, options: FormatMoneyOptions): string {
	return humanFormatter(amount, options).format(toMajorUnitNumber(amount));
}

/**
 * The same door, in parts, for the one caller that has to take the currency symbol out of one
 * bound of a range. Filtering the parts is that caller's presentation rule; knowing the scale is
 * this module's.
 */
export function formatMoneyToParts(
	amount: Money,
	options: FormatMoneyOptions
): Intl.NumberFormatPart[] {
	return humanFormatter(amount, options).formatToParts(toMajorUnitNumber(amount));
}

/**
 * The human door with the currency symbol taken out, and the digits left exactly as the locale
 * writes them.
 *
 * Two callers need this and they need it for different reasons, which is what makes it a door
 * rather than one caller's helper: a split remainder is SPOKEN ("Reste a repartir, 20,00 euros"),
 * where screen-reader pronunciation of the glyph is not reliable enough to carry the unit, and a
 * forecast range shows the symbol once for two bounds ("-74 a -96 EUR").
 *
 * Built by dropping parts rather than by formatting a plain decimal, because the fraction digits
 * belong to the currency and a plain decimal would need them restated as a literal, which is the
 * assumption this module exists to hold once. The `literal` part goes with the currency: it is the
 * separating space that only exists because the symbol does.
 */
export function formatMoneyWithoutSymbol(amount: Money, options: FormatMoneyOptions): string {
	return formatMoneyToParts(amount, options)
		.filter((part) => part.type !== 'currency' && part.type !== 'literal')
		.map((part) => part.value)
		.join('');
}

/**
 * The outbound machine door: a stable decimal string, for the CSV export and the naming report.
 *
 * A dot, exactly `exponent` fraction digits, no grouping and no symbol, whatever the locale.
 * **This is a frozen format** (see the interface audit, Part 3), which is why it is a separate door
 * from the human one: changing how a reader sees an amount must not be able to change what a
 * downstream tool parses.
 *
 * Built by string arithmetic on the integer rather than by dividing and calling `toFixed`, so the
 * result is exact at every magnitude instead of exact at the magnitudes anyone happened to test.
 */
export function toDecimalString(amount: Money): string {
	const { minorUnits, exponent } = amount;
	const negative = minorUnits < 0;
	const digits = Math.abs(minorUnits).toString();
	if (exponent <= 0) return `${negative ? '-' : ''}${digits}`;

	const padded = digits.padStart(exponent + 1, '0');
	const major = padded.slice(0, padded.length - exponent);
	const fraction = padded.slice(padded.length - exponent);
	return `${negative ? '-' : ''}${major}.${fraction}`;
}

/**
 * The editable door: the value that goes INTO a text field the user can retype.
 *
 * It differs from the machine door in exactly one way and for exactly one reason: it uses the
 * decimal separator the reader types, because the field is theirs. It carries no grouping and no
 * symbol, so that whatever it writes, `parseMoney` reads back. That round trip is the door's whole
 * contract and it is asserted as a property rather than on examples.
 *
 * The four sites this replaces hardcoded a French comma, so an English reader editing a budget was
 * handed "1234,50" to correct.
 */
export function toInputValue(amount: Money, locale: string): string {
	const decimal = toDecimalString(amount);
	if (amount.exponent <= 0) return decimal;
	return decimal.replace('.', decimalSeparator(locale));
}

function decimalSeparator(locale: string): string {
	return (
		new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')
			?.value ?? '.'
	);
}

/**
 * The lossy exit: an amount as a major-unit number.
 *
 * It exists for the two consumers that require a number rather than text (the model prompt, which
 * misread raw minor units as dollars, and `Intl`, which takes one). It is a `number`, so it is
 * subject to binary floating point and is not a storage or an interchange format. Anything written
 * to a file or read by another tool goes through `toDecimalString`.
 *
 * ## Why the display door still goes through here, which looks like a mistake and is not
 *
 * `Intl.NumberFormat.prototype.format` accepts a decimal STRING and keeps precision past the float
 * range (measured on Node 24.18, and in the spec since ES2023), so the human door could consume
 * `toDecimalString` and have no float on its path at all. Two measurements say not to.
 *
 * The float only diverges from the exact decimal above roughly 9e13 MAJOR units, swept
 * deterministically over exponents 2 to 4; this application's own caps are 1e10 for a manual entry
 * and 1e11 for a net worth balance, so no reachable amount differs. And the string path is NOT
 * behaviour-preserving: `format(-0)` renders "-0,00" while `format('0.00')` renders "0,00", and
 * `domain/netWorth.ts` carries a guard that exists precisely because of the first. Swapping them
 * would quietly retire that guard's reason while the guard stayed in the tree.
 *
 * So the exactness belongs where a wrong digit is read by a machine, which is `toDecimalString`,
 * and it is already there.
 */
export function toMajorUnitNumber(amount: Money): number {
	return amount.minorUnits / 10 ** amount.exponent;
}

/**
 * The largest amount of one transaction, split part, budget, rule bound or alert, in major units of
 * its own currency: ten billion. High enough for a home in the units worth least (dong, rupiah,
 * #1741), low enough that 1,000 rows at the bound, a full statement, still sum exactly in a
 * two-decimal unit. The restore holds recurring payments and alert amounts to it, so an older
 * version refuses a file above its own.
 */
export const MAX_MANUAL_AMOUNT_MAJOR = 10_000_000_000;

/**
 * Manual transaction amount (dashboard "add transaction" form): comma or dot decimal, no thousands
 * separator, no explicit "+" sign, zero rejected (a transaction always has a direction), bounded to
 * `MAX_MANUAL_AMOUNT_MAJOR`. Read at the destination's exponent (#1451): « 1000 » is 1000 minor
 * units for yen and 100000 for euros, and « 10.5 » is refused for yen.
 */
export function parseManualAmountCents(value: string, denomination: Denomination): number | null {
	return (
		parseMoney(value, {
			...denomination,
			allowZero: false,
			maxAbsMinorUnits: maxMinorUnits(MAX_MANUAL_AMOUNT_MAJOR, denomination),
			requireSafeInteger: true
		})?.minorUnits ?? null
	);
}

/**
 * The symbol a locale uses for a currency, for a field's decorative suffix.
 *
 * Derived rather than written down, because a hardcoded `€` is one of the three literals this
 * design set out to remove and because the symbol is a LOCALE's opinion, not a property of the
 * amount: a French reader sees `€` where an American sees `US$` for the same stored row.
 *
 * Degrades rather than throwing, and the degradation is done by hand because `Intl` does not do
 * all of it. MEASURED: an UNKNOWN but well-formed code renders as itself (`ZZZ` gives `"ZZZ"`),
 * while a MISTYPED one raises a `RangeError` (`EU`, `EURO`, `ABC DEF` all throw). An earlier
 * version of this comment claimed `Intl` never throws and that a mistyped code would degrade too;
 * only the first half was true, and the test covered only the input where it was.
 *
 * The `catch` is what makes the sentence true. A currency suffix is decoration, and decoration
 * must not be able to take down the form it sits beside; `money()` refuses a malformed code on the
 * way IN, so anything reaching here has either been stored before that refusal existed or is a
 * caller passing a literal.
 */
export function currencySymbol(currency: string, locale: string): string {
	try {
		const parts = new Intl.NumberFormat(locale, {
			style: 'currency',
			currency,
			minimumFractionDigits: 0,
			maximumFractionDigits: 0
		}).formatToParts(0);
		return parts.find((part) => part.type === 'currency')?.value ?? currency;
	} catch {
		return currency;
	}
}

/**
 * Drops the zeros that end a machine decimal's fraction, then a separator left bare: « 1500.00 » is
 * « 1500 », « 1,250 » is « 1,25 » (#1500). The caller has checked the shape: digits, ONE separator,
 * at least one fraction digit, so the scan stops at the separator at the latest.
 *
 * A loop, not `/0+$/` (#1568): an unanchored end match restarts at every zero and backtracks over
 * the rest, so a file amount of 255,000 zeros then a digit cost 20 s on the event loop.
 */
export function withoutFractionZeros(decimal: string): string {
	let end = decimal.length;
	while (decimal[end - 1] === '0') end--;
	if (decimal[end - 1] === '.' || decimal[end - 1] === ',') end--;
	return decimal.slice(0, end);
}
