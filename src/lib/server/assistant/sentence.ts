import { CURRENCY_CODES } from '$lib/domain/currencies';
import { normalizeForMatch } from '$lib/domain/normalize';
import type { Amount, Facts } from './card';

/**
 * WHAT THE MODEL WROTE, CHECKED BEFORE ANYBODY READS IT. The cards carry the figures; the sentence is
 * a comfort. So one doubt withholds the whole sentence, and the card stays.
 *
 * A sentence passes when:
 *
 * - each amount stands beside its currency and is one a tool returned in it. The app draws the tool's
 *   own figure, sign included, so « your balance is 120 EUR » is drawn as -120 when that is the balance;
 * - each percentage is one a tool returned;
 * - each other number is a count a tool returned, a small one the member typed (« my 3 largest »), or
 *   a day, month or year of the cards or the question, where a date is written;
 * - no number is hidden in a multiplier, a fraction or another script, and one written in words is a
 *   count a tool returned;
 * - each reference is one the app gave;
 * - it holds no link and no address.
 *
 * An amount the member typed is no exception: « did I spend 500 EUR? » is not answered « yes, 500 EUR »
 * on their word alone.
 *
 * NOT CAUGHT, and said in the documentation: a true figure in a false sentence. « Restaurants:
 * 131.50 » passes when 131.50 is what the gifts cost.
 */
export type Segment =
	| { kind: 'text'; text: string }
	/** What a bank or a shop wrote. Shown as a quotation, never as the assistant's words. */
	| { kind: 'label'; text: string }
	/** Drawn by the app from the tool's own figure, so that the discreet mode can hide it. */
	| { kind: 'amount'; amount: Amount };

const words = (list: string) => list.split(' ');

const MONTHS = new Map(
	[
		'january janvier jan janv',
		'february fevrier feb fevr',
		'march mars mar',
		'april avril apr avr',
		'may mai',
		'june juin jun',
		'july juillet jul juil',
		'august aout aug',
		'september septembre sept sep',
		'october octobre oct',
		'november novembre nov',
		'december decembre dec'
	].flatMap((names, index) => words(names).map((name) => [name, index + 1] as const))
);
const ORDINALS = new Set(words('er st nd rd th e eme'));
const BEFORE_A_DAY = new Set(words('le au du the on day jour'));
const AFTER_A_DAY = new Set(words('et and puis then au to a until de du of each or ou'));
const BEFORE_A_YEAR = new Set(
	words('in en since depuis during vs versus year annee fin debut end')
);
/** These also come before a count: « a total of 2027 purchases », « more than 2027 purchases ». */
const BEFORE_A_YEAR_OR_A_COUNT = new Set(
	words(
		'of de du for pour over sur contre against from to until and et between entre than que by with avec'
	)
);
/** What follows a year and never a count: « between 2026 and 2027 your spending rose ». */
const AFTER_A_YEAR = new Set(
	words('you your vous votre vos the le la les it il elle is are was were est sont s all with avec')
);
const BETWEEN_DAYS = new Set(words('au a to and et until through jusqu'));

/** Numbers in words. « One » and « un », articles as often as numbers, are only refused as money. */
const ONE = new Set(words('one un une'));
/** « Below zero », « passe sous zéro ». */
const BEFORE_ZERO = new Set(words('below above under over sous de a to than'));
const NUMBER_WORDS = new Map(
	(
		[
			['zero', 0],
			['two deux', 2],
			['three trois', 3],
			['four quatre', 4],
			['five cinq', 5],
			['six', 6],
			['seven sept', 7],
			['eight huit', 8],
			['nine neuf', 9],
			['ten dix', 10],
			['eleven onze', 11],
			['twelve douze', 12],
			['thirteen treize', 13],
			['fourteen quatorze', 14],
			['fifteen quinze', 15],
			['sixteen seize', 16],
			['seventeen', 17],
			['eighteen', 18],
			['nineteen', 19],
			['twenty vingt vingts', 20],
			['thirty trente', 30],
			['forty quarante', 40],
			['fifty cinquante', 50],
			['sixty soixante', 60],
			['seventy septante', 70],
			['eighty huitante octante', 80],
			['ninety nonante', 90]
		] as const
	).flatMap(([names, value]) => words(names).map((name) => [name, value] as const))
);
const THE = new Set(words('the these les ces'));
const PERCENT_WORDS = new Set(words('percentage pourcentage point points pct'));
const PERIODS = new Set(words('months periods years mois periodes annees'));
/** Words that make a figure out of another one, or round one: nothing to check them against. */
const MAKES_A_FIGURE = new Set(
	words(
		'k m bn md cent cents hundred hundreds centaine centaines thousand thousands mille millier milliers ' +
			'million millions milliard milliards billion billions dozen dozens douzaine dizaine dizaines ' +
			'quinzaine vingtaine trentaine quarantaine cinquantaine twice thrice double doubled doubles ' +
			'doublement triple tripled triples quadruple half halved halves moitie demi demie tiers quart ' +
			'quarts quarter quarters centime centimes penny pence third thirds fifth fifths sixth sixths ' +
			'seventh sevenths eighth eighths ninth ninths tenth tenths cinquieme cinquiemes sixieme sixiemes ' +
			'septieme huitieme neuvieme dixieme dixiemes centieme quadrupled quadruples quintuple quintupled ' +
			'trillion trillions billiard mil mio mrd'
	)
);

const CODES: ReadonlySet<string> = new Set(CURRENCY_CODES);
/** Every sign a currency is written with, to the codes it can stand for. */
const SIGNS: ReadonlyMap<string, ReadonlySet<string>> = (() => {
	const signs = new Map<string, Set<string>>();
	for (const locale of ['en', 'fr']) {
		for (const currency of CURRENCY_CODES) {
			for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
				const sign = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay })
					.formatToParts(0)
					.find(({ type }) => type === 'currency')!
					.value.normalize('NFKC');
				// One letter (« R », « K ») is no sign on its own: it stays a letter glued to a number.
				if (/^\p{L}$/u.test(sign)) continue;
				signs.set(sign, (signs.get(sign) ?? new Set()).add(currency));
			}
		}
	}
	return signs;
})();
const none: ReadonlySet<string> = new Set();
/** A currency in words. One whose word names several currencies, or none here, is never a match. */
const CURRENCY_WORDS = new Map<string, ReadonlySet<string>>([
	...words('euro euros').map((word) => [word, new Set(['EUR'])] as const),
	...words('dollar dollars').map((word) => [word, SIGNS.get('$') ?? none] as const),
	...words('pound pounds livre livres sterling').map((word) => [word, new Set(['GBP'])] as const),
	...words('yen yens').map((word) => [word, new Set(['JPY'])] as const),
	...words('franc francs').map((word) => [word, new Set(['CHF', 'XOF', 'XAF', 'XPF'])] as const),
	...words(
		'dirham dirhams dinar dinars rupee rupees roupie roupies peso pesos rouble roubles ruble rubles ' +
			'real reais yuan yuans couronne couronnes krona kronor krone kroner zloty zlotys forint forints ' +
			'leu lei won wons lira lire lires rand rands buck bucks quid balle balles ' +
			'baht bahts crown crowns shekel shekels hryvnia hryvnias naira cedi cedis shilling shillings ' +
			'riyal riyals ringgit taka dong tenge lari bitcoin bitcoins btc'
	).map((word) => [word, none] as const)
]);

type Token =
	| {
			kind: 'reference' | 'isoDay' | 'shortDay' | 'number' | 'word' | 'space' | 'sign';
			text: string;
	  }
	| { kind: 'other'; text: string };

const TOKEN =
	/(?<reference>REF\d+)|(?<isoDay>\d{4}-\d{2}(?:-\d{2})?(?!\d))|(?<shortDay>\d{1,2}\/\d{1,2}(?:\/\d{4})?(?![\d/]))|(?<number>\d{1,3}(?:[ '’.,]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)?)|(?<space>\s+)|(?<word>[\p{L}\p{M}]+)|(?<sign>\p{Sc}|%)|(?<other>[^])/gu;

function tokensOf(text: string): Token[] {
	const tokens: Token[] = [];
	for (const match of text.matchAll(TOKEN)) {
		const [kind, value] = Object.entries(match.groups!).find(([, group]) => group !== undefined)!;
		tokens.push({ kind, text: value } as Token);
	}
	return tokens;
}

/** The values a written number can stand for: « 1.234 » is one and a bit, or a thousand and more. */
function readings(written: string): { whole: string; fraction: string }[] {
	const digits = written.replace(/[ '’]/g, '');
	const separators = digits.replace(/\d/g, '');
	const bare = (text: string) => text.replace(/^0+(?=\d)/, '');
	if (separators === '') return [{ whole: bare(digits), fraction: '' }];
	const at = Math.max(digits.lastIndexOf(','), digits.lastIndexOf('.'));
	const last = {
		whole: bare(digits.slice(0, at).replace(/[.,]/g, '')),
		fraction: digits.slice(at + 1)
	};
	const grouped = { whole: bare(digits.replace(/[.,]/g, '')), fraction: '' };
	const first = separators[0];
	const same = [...separators].every((separator) => separator === first);
	if (separators.length === 1) return last.fraction.length === 3 ? [last, grouped] : [last];
	if (same) return last.fraction.length === 3 ? [grouped] : [];
	// « 1,234.50 »: the last separator is the decimal one, and it is written once.
	return separators.indexOf(digits[at]) === separators.length - 1 ? [last] : [];
}

const plain = ({ whole, fraction }: { whole: string; fraction: string }) => {
	const kept = fraction.replace(/0+$/, '');
	return kept ? `${whole}.${kept}` : whole;
};

function minorUnits({ whole, fraction }: { whole: string; fraction: string }, exponent: number) {
	const kept = fraction.replace(/0+$/, '');
	return kept.length > exponent ? null : Number(whole + kept.padEnd(exponent, '0'));
}

interface WrittenDate {
	/** The last token it takes. */
	end: number;
	days: number[];
	month: number;
	year: number | null;
}

/** The token after `at`, or before it with -1, that is not a space. */
function beside(tokens: readonly Token[], at: number, step: 1 | -1): number {
	let index = at + step;
	while (tokens[index]?.kind === 'space') index += step;
	return index;
}

const wordAt = (tokens: readonly Token[], at: number) =>
	tokens[at]?.kind === 'word' ? normalizeForMatch(tokens[at].text) : '';
const dayAt = (tokens: readonly Token[], at: number) =>
	tokens[at]?.kind === 'number' && /^\d{1,2}$/.test(tokens[at].text)
		? Number(tokens[at].text)
		: null;
const pastOrdinal = (tokens: readonly Token[], at: number) =>
	ORDINALS.has(wordAt(tokens, at + 1)) ? at + 1 : at;

/** « 30 nov. 2026 », and « November 30, 2026 » where a day comes first. */
function yearAfter(
	tokens: readonly Token[],
	at: number,
	hasDay: boolean
): { end: number; year: number | null } {
	let next = beside(tokens, at, 1);
	const mark = tokens[next]?.text;
	if (mark === '.' || (mark === ',' && hasDay)) next = beside(tokens, next, 1);
	const isYear =
		tokens[next]?.kind === 'number' &&
		/^(?:19|20)\d{2}$/.test(tokens[next].text) &&
		!isMeasuredAfter(tokens, next);
	return isYear ? { end: next, year: Number(tokens[next].text) } : { end: at, year: null };
}

/** « 30 novembre 2026 », « du 1er au 15 mars », « November 1 to 15 », « mars 2026 ». */
function dateAt(tokens: readonly Token[], at: number): WrittenDate | null {
	const connects = (index: number) =>
		BETWEEN_DAYS.has(wordAt(tokens, index)) || /^[-–]$/.test(tokens[index]?.text ?? '');
	const first = dayAt(tokens, at);
	if (first !== null) {
		// « €20 November ».
		if (currencyOf(tokens[beside(tokens, at, -1)])) return null;
		const days = [first];
		let next = beside(tokens, pastOrdinal(tokens, at), 1);
		if (connects(next)) {
			const second = beside(tokens, next, 1);
			const day = dayAt(tokens, second);
			if (day === null) return null;
			days.push(day);
			next = beside(tokens, pastOrdinal(tokens, second), 1);
		}
		if (['de', 'of'].includes(wordAt(tokens, next))) next = beside(tokens, next, 1);
		const month = MONTHS.get(wordAt(tokens, next));
		return month === undefined ? null : { days, month, ...yearAfter(tokens, next, true) };
	}
	const month = MONTHS.get(wordAt(tokens, at));
	if (month === undefined) return null;
	const days: number[] = [];
	let end = at;
	let next = beside(tokens, at, 1);
	if (tokens[next]?.text === '.') next = beside(tokens, next, 1);
	const day = dayAt(tokens, next);
	if (day !== null && !currencyBeside(tokens, next) && !isMeasuredAfter(tokens, next)) {
		days.push(day);
		end = pastOrdinal(tokens, next);
		const link = beside(tokens, end, 1);
		const second = connects(link) ? beside(tokens, link, 1) : -1;
		const last = dayAt(tokens, second);
		if (last !== null && !currencyBeside(tokens, second)) {
			days.push(last);
			end = pastOrdinal(tokens, second);
		}
	}
	const { end: last, year } = yearAfter(tokens, end, days.length > 0);
	// A month with neither day nor year holds no number to check.
	return days.length === 0 && year === null ? null : { end: last, days, month, year };
}

/** The codes a token can name as a currency, or `null` when it names none. */
function currencyOf(token: Token | undefined): ReadonlySet<string> | null {
	if (token?.kind === 'sign') return token.text === '%' ? null : (SIGNS.get(token.text) ?? none);
	if (token?.kind !== 'word') return null;
	if (CODES.has(token.text)) return new Set([token.text]);
	return SIGNS.get(token.text) ?? CURRENCY_WORDS.get(normalizeForMatch(token.text)) ?? null;
}

/** The currency written against a number, and where: after it, else before it. */
function currencyBeside(tokens: readonly Token[], at: number, taken = -1) {
	for (const step of [1, -1] as const) {
		const index = beside(tokens, at, step);
		const codes = index === taken ? null : currencyOf(tokens[index]);
		if (codes) return { index, codes };
	}
	return null;
}

/** Codes that are words too, in one language or the other: « your 14 top purchases », « ils ». */
const ALSO_WORDS = new Set(words('all top try cup pen mad bob cop mop gel bam sos ils'));
const isCode = (text: string) =>
	CODES.has(text.toUpperCase()) && !ALSO_WORDS.has(text.toLowerCase());
/**
 * Whether money or a percentage follows a number, however it is written: « 14 usd », « 14 Swiss
 * francs », « 14 percentage points ». Only for refusing: none of them names an amount here.
 */
function isMeasuredAfter(tokens: readonly Token[], at: number): boolean {
	const index = beside(tokens, at, 1);
	const next = tokens[index];
	if (next?.text === '%' || currencyOf(next)) return true;
	if (next?.kind !== 'word') return false;
	const second = tokens[beside(tokens, index, 1)];
	return (
		isCode(next.text) ||
		PERCENT_WORDS.has(wordAt(tokens, index)) ||
		(second?.kind === 'word' && currencyOf(second) !== null)
	);
}

/** What the member typed themselves and the answer may say again: « my 3 largest », « since March ». */
interface Typed {
	counts: Set<number>;
	dates: string[];
	years: Set<number>;
}

/** What people count by hand. Above it, a bare number in a question is more likely money. */
const TYPED_COUNT_MAX = 20;

const dateKeys = ({ days, month, year }: WrittenDate) =>
	(days.length > 0 ? days : [null]).map((day) => `${year ?? ''}/${month}/${day ?? ''}`);

function typedBy(questions: readonly string[]): Typed {
	const typed: Typed = { counts: new Set(), dates: [], years: new Set() };
	for (const question of questions) {
		const tokens = tokensOf(cleaned(question));
		for (let at = 0; at < tokens.length; at++) {
			const date = dateAt(tokens, at);
			if (date) {
				typed.dates.push(...dateKeys(date));
				if (date.year) typed.years.add(date.year);
				at = date.end;
			} else if (tokens[at].kind === 'number') {
				if (!/^\d+$/.test(tokens[at].text) || isMeasured(tokens, at)) continue;
				const value = Number(tokens[at].text);
				if (/^(?:19|20)\d{2}$/.test(tokens[at].text)) typed.years.add(value);
				else if (value <= TYPED_COUNT_MAX) typed.counts.add(value);
			}
		}
	}
	return typed;
}

const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
/** One spelling for what reads the same, then the marks of a page that is not one taken out. */
const cleaned = (text: string) =>
	text
		.normalize('NFKC')
		.replace(UNSEEN, '')
		.replace(/\p{Zs}/gu, ' ')
		.replace(/\*+|`+|^#+ |^> /gm, '')
		.replace(/\b(?:pour ?cents?|per ?cent)\b/gi, '%')
		.replace(/^ *(?:10|[1-9])[.)] (?=\p{L})/gmu, '');

/** A link, an address, or a name a browser would open. */
const LEADS_AWAY = /@|:\/\/|\]\(|\bwww\.|[\p{L}\p{N}-]\.\p{L}{2,}/iu;
/** Read before « ½ » is spelled « 1⁄2 ». */
const OTHER_DIGITS = /(?![0-9])\p{N}/u;
/** Where numbers are letters: « 五百 ». */
const OTHER_SCRIPT = /(?!\p{Script=Latin})\p{L}/u;
/** Far above what `ANSWER_TOKENS` lets an honest model write: a bound on the work below. */
const SENTENCE_MAX_CHARS = 4000;

/** The sentence, in pieces the app can draw, or `null` when it is withheld. */
export function checkSentence(
	written: string,
	facts: Facts,
	questions: readonly string[]
): Segment[] | null {
	if (written.length > SENTENCE_MAX_CHARS) return null;
	const text = cleaned(written).trim();
	if (!text || LEADS_AWAY.test(text) || OTHER_DIGITS.test(written)) return null;
	const typed = typedBy(questions);
	const segments: Segment[] = [];
	const say = (piece: string) => {
		const last = segments.at(-1);
		if (last?.kind === 'text') last.text += piece;
		else segments.push({ kind: 'text', text: piece });
	};

	const tokens = tokensOf(text);
	let taken = -1;
	for (let at = 0; at < tokens.length; at++) {
		const token = tokens[at];
		const name = nameAt(tokens, at, facts.names);
		if (name) {
			say(name.text);
			at = name.end;
			continue;
		}
		const date = dateAt(tokens, at);
		if (date) {
			if (!dateIsKnown(date, facts, typed)) return null;
			for (let each = at; each <= date.end; each++) say(tokens[each].text);
			at = date.end;
			continue;
		}
		if (token.kind === 'reference') {
			const label = facts.references.get(token.text);
			if (label === undefined) return null;
			segments.push({ kind: 'label', text: label });
			continue;
		}
		if (token.kind === 'isoDay') {
			if (!facts.days.has(token.text) && !facts.months.has(token.text)) return null;
			say(token.text);
			continue;
		}
		if (token.kind === 'shortDay') {
			const isDate =
				token.text.length > 5 || BEFORE_A_DAY.has(wordAt(tokens, beside(tokens, at, -1)));
			if (!isDate || !shortDayIsKnown(token.text, facts.days)) return null;
			say(token.text);
			continue;
		}
		if (token.kind === 'word') {
			const word = normalizeForMatch(token.text);
			if (MAKES_A_FIGURE.has(word) || /^REFS?$/.test(token.text)) return null;
			if (OTHER_SCRIPT.test(token.text)) return null;
			const next = tokens[beside(tokens, at, 1)];
			if (ONE.has(word) && isMeasuredAfter(tokens, at)) return null;
			const value = NUMBER_WORDS.get(word);
			if (value !== undefined) {
				const joined = tokens[at + 1]?.text === '-' ? wordAt(tokens, at + 2) : '';
				if (isMeasuredAfter(tokens, at)) return null;
				const following = normalizeForMatch(next?.text ?? '');
				const isLonger = (written: string) => NUMBER_WORDS.has(written) || ONE.has(written);
				if (isLonger(joined) || isLonger(following)) return null;
				// « Vingt et un ».
				if (value >= 20 && following === 'et') return null;
				const isSaid =
					facts.counts.has(value) ||
					(value === 2 && isTheTwoPeriods(tokens, at)) ||
					(value === 0 && BEFORE_ZERO.has(wordAt(tokens, beside(tokens, at, -1))));
				if (!isSaid) return null;
			}
			say(token.text);
			continue;
		}
		if (token.kind !== 'number') {
			say(token.text);
			continue;
		}

		const checked = checkNumber(tokens, at, taken, facts, typed);
		if (!checked) return null;
		if (checked.amount) {
			// The app writes the currency with the figure, so the one the model wrote beside it goes.
			// Its sign too: the figure carries the tool's.
			const currencyFirst = checked.currency !== null && checked.currency < at;
			const from = currencyFirst ? checked.currency! : at;
			dropLast(segments, tokens, minusBefore(tokens, from) ?? from, at);
			segments.push({ kind: 'amount', amount: checked.amount });
			if (checked.currency !== null && checked.currency > at) at = taken = checked.currency;
		} else {
			say(token.text);
		}
	}
	return unquoted(segments);
}

/** « between the two months »: the pair a comparison is about, not a figure. */
const isTheTwoPeriods = (tokens: readonly Token[], at: number) =>
	THE.has(wordAt(tokens, beside(tokens, at, -1))) &&
	PERIODS.has(wordAt(tokens, beside(tokens, at, 1)));

function checkNumber(
	tokens: readonly Token[],
	at: number,
	taken: number,
	facts: Facts,
	typed: Typed
): { amount?: Amount; currency: number | null } | null {
	const { text } = tokens[at];
	const after = tokens[at + 1];
	// « 1.234.5 »: what was read is a piece of something else.
	if (after && /^[.,'’]$/.test(after.text) && tokens[at + 2]?.kind === 'number') return null;
	// « 1 / 2 », « 2 × 14 »: a figure made out of two.
	for (const step of [1, -1] as const) {
		const mark = beside(tokens, at, step);
		const isBetween = tokens[beside(tokens, mark, step)]?.kind === 'number';
		if (isBetween && /^[/⁄∕÷×+=^]$/.test(tokens[mark].text)) return null;
	}
	const values = readings(text);
	if (tokens[beside(tokens, at, 1)]?.text === '%') {
		const known = values.some((value) => facts.percents.has(Number(plain(value))));
		return known ? { currency: null } : null;
	}
	const currency = currencyBeside(tokens, at, taken);
	if (currency) {
		const found = facts.amounts.filter(
			(each) =>
				currency.codes.has(each.currency) &&
				values.some((value) => minorUnits(value, each.exponent) === Math.abs(each.cents))
		);
		const isNegative = minusBefore(tokens, Math.min(at, currency.index)) !== null;
		const amount = found.find(({ cents }) => cents < 0 === isNegative) ?? found[0];
		return amount ? { amount, currency: currency.index } : null;
	}

	// An amount without its currency, or with one not known here (« 92.33 Swiss francs »).
	if (!/^\d+$/.test(text)) return null;
	// A letter against a number makes another thing of it: « N26 », « x20 », « 2k », « 2 grand ».
	const ordinal = pastOrdinal(tokens, at) > at;
	if ((after?.kind === 'word' && !ordinal) || tokens[at - 1]?.kind === 'word') return null;
	const before = wordAt(tokens, beside(tokens, at, -1));
	const next = wordAt(tokens, beside(tokens, pastOrdinal(tokens, at), 1));
	if (next === 'grand' || isMeasured(tokens, at)) return null;
	const value = Number(text);
	if (facts.counts.has(value) || typed.counts.has(value)) return { currency: null };
	const isDay =
		(ordinal || BEFORE_A_DAY.has(before)) &&
		(next === '' || AFTER_A_DAY.has(next)) &&
		[...facts.days].some((day) => Number(day.slice(8)) === value);
	const previous = beside(tokens, at, -1);
	const startsOrStandsAlone =
		tokens[at - 1]?.text.includes('\n') || /^[.!?(,;–-]?$/.test(tokens[previous]?.text ?? '');
	// « From 2026 to 2027 spending rose ».
	const endsARange =
		BETWEEN_DAYS.has(before) && /^(?:19|20)\d{2}$/.test(tokens[beside(tokens, previous, -1)]?.text);
	const isYear =
		(BEFORE_A_YEAR.has(before) ||
			endsARange ||
			((startsOrStandsAlone || BEFORE_A_YEAR_OR_A_COUNT.has(before)) &&
				(next === '' || AFTER_A_DAY.has(next) || AFTER_A_YEAR.has(next)))) &&
		(typed.years.has(value) ||
			[...facts.months].some((month) => Number(month.slice(0, 4)) === value));
	return isDay || isYear ? { currency: null } : null;
}

/** The minus sign written against the figure that starts at `at`, not the dash of « 10-20 ». */
function minusBefore(tokens: readonly Token[], at: number): number | null {
	if (!/^[-−]$/.test(tokens[at - 1]?.text ?? '')) return null;
	const before = tokens[at - 2];
	return !before || before.kind === 'space' || before.text === '(' ? at - 1 : null;
}

function dateIsKnown(date: WrittenDate, facts: Facts, typed: Typed): boolean {
	const keys = dateKeys(date);
	if (keys.every((key) => typed.dates.includes(key))) return true;
	const { days, month, year } = date;
	const sameMonth = (known: string) =>
		Number(known.slice(5, 7)) === month && (year === null || Number(known.slice(0, 4)) === year);
	if (days.length === 0) return [...facts.months].some(sameMonth);
	return days.every((day) =>
		[...facts.days].some((known) => sameMonth(known) && Number(known.slice(8)) === day)
	);
}

/** Either order, since both are written: the day and the month have to be known together. */
function shortDayIsKnown(written: string, days: ReadonlySet<string>): boolean {
	const [one, two, year] = written.split('/').map(Number);
	return [...days].some((day) => {
		const [knownYear, month, date] = day.split('-').map(Number);
		const sameDay = (one === date && two === month) || (one === month && two === date);
		return sameDay && (year === undefined || year === knownYear);
	});
}

const isMeasured = (tokens: readonly Token[], at: number) => {
	const next = beside(tokens, at, 1);
	const previous = tokens[beside(tokens, at, -1)];
	return (
		currencyBeside(tokens, at) !== null ||
		(previous?.kind === 'word' && isCode(previous.text)) ||
		isMeasuredAfter(tokens, at) ||
		MAKES_A_FIGURE.has(wordAt(tokens, next))
	);
};

/** A name that holds a number, such as « Livret 2 », is read as a name. */
function nameAt(tokens: readonly Token[], at: number, names: ReadonlySet<string>) {
	if (names.size === 0 || tokens[at].kind === 'space') return null;
	for (const name of names) {
		let text = '';
		let end = at - 1;
		while (text.length < name.length && end + 1 < tokens.length) text += tokens[++end].text;
		const cut = tokens[end + 1]?.kind;
		if (text !== name.normalize('NFKC') || cut === 'number' || cut === 'word') continue;
		// « Trip 5000 EUR » is a figure, whatever a category is called.
		const isFigure = tokens
			.slice(at, end + 1)
			.some(({ kind }, index) => kind === 'number' && isMeasured(tokens, at + index));
		if (!isFigure) return { text, end };
	}
	return null;
}

/** Takes back the currency already written before an amount, with the space between them. */
function dropLast(segments: Segment[], tokens: readonly Token[], from: number, to: number): void {
	const last = segments.at(-1);
	if (last?.kind !== 'text') return;
	const written = tokens
		.slice(from, to)
		.map(({ text }) => text)
		.join('');
	if (written && last.text.endsWith(written)) last.text = last.text.slice(0, -written.length);
	if (!last.text) segments.pop();
}

/** The app quotes a label itself, so the marks the model put around a reference go. */
function unquoted(segments: readonly Segment[]): Segment[] {
	const label = (index: number) => segments[index]?.kind === 'label';
	return segments
		.map((segment, index) => {
			if (segment.kind !== 'text') return segment;
			let { text } = segment;
			if (label(index + 1)) text = text.replace(/[«“"]\s*$/, '');
			if (label(index - 1)) text = text.replace(/^\s*[»”"]/, '');
			return { ...segment, text };
		})
		.filter((segment) => segment.kind !== 'text' || segment.text !== '');
}
