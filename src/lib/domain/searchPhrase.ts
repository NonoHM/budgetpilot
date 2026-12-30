import { normalizeForMatch } from './normalize';
import { periodPresetRange, type PeriodRange } from './periodPresets';

/**
 * What a phrase typed in the general search means as filters of Transactions (#1883):
 * « courses novembre » is a category and a month. Fixed words and the member's own names, no model.
 * Everything it reads is shown before it applies, and every word it does not read becomes the text
 * looked for in the labels, so nothing typed is dropped in silence.
 */

/** Past it, a phrase is a pasted label. */
export const MAX_PHRASE_WORDS = 12;
/** Readings offered for one ambiguous phrase. */
const MAX_READINGS = 5;
/** Fewer letters begin too many names. */
const MIN_BEGINNING = 3;
/** Shorter words sit one letter away from another real word: « marché » and « march ». */
const ONE_SLIP_FROM = 6;
const TWO_SLIPS_FROM = 9;

export const PHRASE_PERIODS = [
	'today',
	'yesterday',
	'thisWeek',
	'lastWeek',
	'thisMonth',
	'lastMonth',
	'thisQuarter',
	'lastQuarter',
	'thisYear',
	'lastYear',
	'lastDays',
	'lastWeeks',
	'lastMonths'
] as const;
export type PhrasePeriod = (typeof PHRASE_PERIODS)[number];
export type PhraseType = 'expense' | 'income' | 'classify';

/** The fixed words, in every language at once. `#` stands for a number. */
export interface PhraseWords {
	filler: string[];
	since: string[];
	until: string[];
	/** « last november », « novembre dernier »: the month that a lone name already means. */
	latest: string[];
	types: Record<PhraseType, string[]>;
	periods: Record<PhrasePeriod, string[]>;
	/** January first, each with its name in every language. */
	months: string[][];
	/** Words for the same spending: a category named by one of them answers to all the others. */
	meanings: string[][];
}

interface Named {
	id: string;
	name: string;
}
export interface PhraseNames {
	categories: readonly Named[];
	accounts: readonly Named[];
	tags: readonly Named[];
}

export interface PhraseFilters {
	type?: PhraseType;
	category?: Named;
	account?: Named;
	tag?: Named;
	period?: PeriodRange;
}
export interface PhraseReading extends PhraseFilters {
	/** The words that name no filter, as typed. */
	text: string;
	/** The least sure of its words, on the scale below. */
	rank: number;
}

/** A whole name, an everyday word, a word of a name, a beginning, a slip. The scale of `MatchRank`. */
const WHOLE = 0;
const EVERYDAY = 0.5;
const PART = 1;
const BEGINNING = 2;
export const SLIP = 4;

type Source = 'name' | 'everyday' | 'fixed';
interface Term {
	tokens: string[];
	source: Source;
	/** `n` is the number a `#` stood for. */
	read: (today: string, n: number) => PhraseFilters | null;
}
interface Place {
	term: Term;
	at: number;
}
export interface PhraseVocabulary {
	places: Map<string, Place[]>;
	longest: number;
	filler: Set<string>;
	since: string[][];
	until: string[][];
	latest: Set<string>;
	months: string[][];
}

interface Token {
	word: string;
	start: number;
	end: number;
}
interface Candidate {
	filters: PhraseFilters;
	length: number;
	rank: number;
}

function tokenize(text: string): Token[] {
	return [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map(({ 0: raw, index }) => ({
		word: normalizeForMatch(raw),
		start: index,
		end: index + raw.length
	}));
}
const wordsOf = (text: string): string[] =>
	text === '#'
		? ['#']
		: text
				.split(/(#)/)
				.flatMap((part) => (part === '#' ? [part] : tokenize(part).map(({ word }) => word)));

// ---- Days

const day = (iso: string, days: number): string =>
	new Date(Date.parse(`${iso}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
const monthRange = (year: number, month: number): PeriodRange =>
	periodPresetRange('thisMonth', new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10));
const yearRange = (year: number): PeriodRange => ({ from: `${year}-01-01`, to: `${year}-12-31` });

function periodOf(period: PhrasePeriod, today: string, n: number): PeriodRange | null {
	const [year, month] = today.split('-').map(Number);
	const monday = day(today, -((new Date(`${today}T00:00:00.000Z`).getUTCDay() + 6) % 7));
	switch (period) {
		case 'today':
			return { from: today, to: today };
		case 'yesterday':
			return { from: day(today, -1), to: day(today, -1) };
		case 'thisWeek':
			return { from: monday, to: day(monday, 6) };
		case 'lastWeek':
			return { from: day(monday, -7), to: day(monday, -1) };
		case 'thisMonth':
		case 'lastMonth':
		case 'thisQuarter':
		case 'thisYear':
			return periodPresetRange(period, today);
		case 'lastQuarter':
			return periodPresetRange(
				'thisQuarter',
				day(periodPresetRange('thisQuarter', today).from, -1)
			);
		case 'lastYear':
			return yearRange(year - 1);
		// Today counts, as in « 30 derniers jours » of the period filter.
		case 'lastDays':
			return n > 0 ? { from: day(today, 1 - n), to: today } : null;
		case 'lastWeeks':
			return n > 0 ? { from: day(today, 1 - 7 * n), to: today } : null;
		case 'lastMonths':
			return n > 0 ? { from: monthRange(year, month - n).from, to: today } : null;
	}
}

// ---- Vocabulary

/** The other words for what a category is named after: « Alimentation » answers to « courses ». */
export function everydayWords(categoryName: string, meanings: PhraseWords['meanings']): string[] {
	const own = normalizeForMatch(categoryName);
	return meanings.flatMap((group) =>
		group.some((word) => normalizeForMatch(word) === own) ? group : []
	);
}

export function phraseVocabulary(names: PhraseNames, words: PhraseWords): PhraseVocabulary {
	const terms: Term[] = [];
	const add = (text: string, source: Source, read: Term['read']) => {
		const tokens = wordsOf(text);
		if (tokens.length > 0) terms.push({ tokens, source, read });
	};
	for (const category of names.categories) {
		const read = () => ({ category });
		add(category.name, 'name', read);
		for (const word of everydayWords(category.name, words.meanings)) add(word, 'everyday', read);
	}
	for (const account of names.accounts) add(account.name, 'name', () => ({ account }));
	for (const tag of names.tags) add(tag.name, 'name', () => ({ tag }));
	for (const type of ['expense', 'income', 'classify'] as const)
		for (const word of words.types[type]) add(word, 'fixed', () => ({ type }));
	for (const id of PHRASE_PERIODS)
		for (const word of words.periods[id])
			add(word, 'fixed', (today, n) => {
				const period = periodOf(id, today, n);
				return period && { period };
			});

	const places = new Map<string, Place[]>();
	for (const term of terms) {
		term.tokens.forEach((token, at) => {
			// A fixed or everyday word is read from its start only: « dernier » alone means nothing.
			if (at > 0 && term.source !== 'name') return;
			const there = places.get(token);
			if (there) there.push({ term, at });
			else places.set(token, [{ term, at }]);
		});
	}
	return {
		places,
		longest: terms.reduce((most, { tokens }) => Math.max(most, tokens.length), 1),
		filler: new Set(words.filler.flatMap(wordsOf)),
		since: words.since.map(wordsOf),
		until: words.until.map(wordsOf),
		latest: new Set(words.latest.flatMap(wordsOf)),
		months: words.months.map((month) => month.flatMap(wordsOf))
	};
}

// ---- Matching

/** Edits between two words, two swapped letters counting as one; `most + 1` once past `most`. */
function slips(a: string, b: string, most: number): number {
	if (Math.abs(a.length - b.length) > most) return most + 1;
	let before: number[] = [];
	let last = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i += 1) {
		const row = [i];
		for (let j = 1; j <= b.length; j += 1) {
			const same = a[i - 1] === b[j - 1];
			row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (same ? 0 : 1));
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
				row[j] = Math.min(row[j], before[j - 2] + 1);
		}
		if (Math.min(...row) > most) return most + 1;
		[before, last] = [last, row];
	}
	return last[b.length];
}

/** Whether `typed` is `word` with a slip or two. The first letter is taken as right. */
function isSlipOf(typed: string, word: string): boolean {
	const shortest = Math.min(typed.length, word.length);
	if (shortest < ONE_SLIP_FROM || typed[0] !== word[0]) return false;
	const most = shortest < TWO_SLIPS_FROM ? 1 : 2;
	return slips(typed, word, most) <= most;
}

const isBeginning = (typed: string, word: string) =>
	typed.length >= MIN_BEGINNING && word.startsWith(typed);
const isYear = (word: string | undefined) => /^(19|20)\d\d$/.test(word ?? '');
const isCount = (word: string) => /^\d{1,3}$/.test(word);

/** The length of the first of `phrases` that `words` holds at `from`, 0 when none. */
const lengthAt = (phrases: string[][], words: string[], from: number): number =>
	phrases.find((phrase) => phrase.every((word, i) => words[from + i] === word))?.length ?? 0;

/** Names and fixed words whose words start at `from`, whole or with the last one half typed. */
function termsAt(
	{ places, longest }: PhraseVocabulary,
	words: string[],
	from: number,
	today: string
): Candidate[] {
	const found: Candidate[] = [];
	const push = ({ term }: Place, length: number, rank: number, n: number) => {
		const filters = term.read(today, n);
		if (filters) found.push({ filters, length, rank });
	};
	const word = words[from];
	const starts = [...(places.get(word) ?? []), ...(isCount(word) ? (places.get('#') ?? []) : [])];
	for (const place of starts) {
		const { tokens, source } = place.term;
		let n = isCount(word) ? Number(word) : 0;
		let length = 1;
		for (; length < longest && from + length < words.length; length += 1) {
			const wanted = tokens[place.at + length];
			const typed = words[from + length];
			if (wanted === '#' && isCount(typed)) n = Number(typed);
			else if (wanted !== typed) break;
		}
		const whole = place.at === 0 && length === tokens.length;
		// A word of a name is enough; a fixed word of several has to be whole.
		if (whole) push(place, length, source === 'everyday' ? EVERYDAY : WHOLE, n);
		else if (source === 'name') push(place, length, PART, n);
		const next = words[from + length];
		const wanted = tokens[place.at + length];
		if (
			next &&
			wanted?.startsWith(next) &&
			(source === 'name' || from + length === words.length - 1)
		)
			push(place, length + 1, BEGINNING, n);
	}
	const lastTyped = from === words.length - 1;
	if (word.length >= MIN_BEGINNING && !isCount(word)) {
		for (const [token, there] of places) {
			if (token === word || !token.startsWith(word)) continue;
			for (const place of there) {
				const { source } = place.term;
				// Half a fixed word says little by itself, and nothing in the middle of a phrase.
				if (source === 'name' || (lastTyped && words.length > 1)) push(place, 1, BEGINNING, 0);
			}
		}
	}
	return found;
}

/** One word, with a slip in it, of a name, or the whole of an everyday or fixed word. */
function slipsAt({ places }: PhraseVocabulary, word: string, today: string): Candidate[] {
	const found: Candidate[] = [];
	for (const [token, there] of places) {
		if (!isSlipOf(word, token)) continue;
		for (const { term } of there) {
			if (term.source !== 'name' && term.tokens.length > 1) continue;
			const filters = term.read(today, 0);
			if (filters) found.push({ filters, length: 1, rank: SLIP });
		}
	}
	return found;
}

interface Months {
	months: number[];
	year?: number;
	length: number;
	rank: number;
}

function monthsAt(vocabulary: PhraseVocabulary, words: string[], from: number): Months | null {
	const { months, latest } = vocabulary;
	const word = words[from];
	if (word === undefined) return null;
	if (latest.has(word)) {
		const next = latest.has(words[from + 1]) ? null : monthsAt(vocabulary, words, from + 1);
		return next && { ...next, length: next.length + 1 };
	}
	const matches = (test: (name: string) => boolean) =>
		months.flatMap((names, month) => (names.some(test) ? [month] : []));
	const levels = [
		[WHOLE, (name: string) => name === word],
		[BEGINNING, (name: string) => words.length > 1 && isBeginning(word, name)],
		[SLIP, (name: string) => isSlipOf(word, name)]
	] as const;
	for (const [rank, test] of levels) {
		const found = matches(test);
		if (found.length === 0) continue;
		const year = isYear(words[from + 1]) ? Number(words[from + 1]) : undefined;
		const second = year !== undefined || latest.has(words[from + 1]);
		return { months: found, year, length: second ? 2 : 1, rank };
	}
	return null;
}

/**
 * « novembre », « nov 2025 », « 2025 », « janvier à mars », « depuis septembre », « jusqu'à mars »
 * from the start of that year.
 */
function periodsAt(
	vocabulary: PhraseVocabulary,
	words: string[],
	from: number,
	today: string
): Candidate[] {
	const [thisYear, thisMonth] = today.split('-').map(Number);
	/** Without a year, the latest one that has started. */
	const latest = (month: number) => (month < thisMonth ? thisYear : thisYear - 1);
	const candidate = (period: PeriodRange, length: number, rank: number): Candidate[] =>
		period.from <= period.to ? [{ filters: { period }, length, rank }] : [];

	/** « hier », « le mois dernier »: the periods written in the word lists. */
	const fixedAt = (at: number) =>
		at < words.length
			? termsAt(vocabulary, words, at, today).filter(({ filters }) => filters.period)
			: [];

	const since = lengthAt(vocabulary.since, words, from);
	// « à » and « to » begin no range by themselves, « jusqu'à » does.
	const upTo = vocabulary.filler.has(words[from]) ? 0 : lengthAt(vocabulary.until, words, from);
	if (since > 0 || upTo > 0) {
		const at = from + (since || upTo);
		return [...periodsAt(vocabulary, words, at, today), ...fixedAt(at)].flatMap(
			({ filters: { period }, length, rank }) =>
				candidate(
					since > 0
						? { from: period!.from, to: today }
						: { from: `${period!.to.slice(0, 4)}-01-01`, to: period!.to },
					at - from + length,
					rank
				)
		);
	}
	if (isYear(words[from])) {
		const between = lengthAt(vocabulary.until, words, from + 1);
		const end = words[from + 1 + between];
		if (between > 0 && isYear(end) && end >= words[from])
			return candidate({ from: `${words[from]}-01-01`, to: `${end}-12-31` }, 2 + between, WHOLE);
		return candidate(yearRange(Number(words[from])), 1, WHOLE);
	}
	const first = monthsAt(vocabulary, words, from);
	if (!first) return [];

	const until = lengthAt(vocabulary.until, words, from + first.length);
	if (until > 0) {
		const [start] = first.months;
		const ranges = fixedAt(from + first.length + until).flatMap(({ filters, length, rank }) =>
			candidate(
				{ from: monthRange(first.year ?? latest(start), start).from, to: filters.period!.to },
				first.length + until + length,
				Math.max(first.rank, rank)
			)
		);
		if (ranges.length > 0) return ranges;
	}
	const last = monthsAt(vocabulary, words, from + first.length + until);
	if (last) {
		const [start] = first.months;
		const ranges = last.months.flatMap((end) => {
			// A range that crosses the new year ends the year after it starts.
			const crossed = start <= end ? 0 : 1;
			const endYear = last.year ?? (first.year === undefined ? latest(end) : first.year + crossed);
			return candidate(
				{
					from: monthRange(first.year ?? endYear - crossed, start).from,
					to: monthRange(endYear, end).to
				},
				first.length + until + last.length,
				Math.max(first.rank, last.rank)
			);
		});
		if (ranges.length > 0) return ranges;
	}
	return first.months.flatMap((month) =>
		candidate(monthRange(first.year ?? latest(month), month), first.length, first.rank)
	);
}

// ---- Reading

/** The surest candidates at `from`: whole words before a beginning, the longest first. */
function bestAt(
	vocabulary: PhraseVocabulary,
	words: string[],
	from: number,
	today: string,
	guess: boolean
): Candidate[] {
	const periods = periodsAt(vocabulary, words, from, today);
	const terms = termsAt(vocabulary, words, from, today);
	let found = [
		...(guess ? terms : terms.filter(({ filters, rank }) => rank <= PART || filters.period)),
		...periods
	];
	const filler = vocabulary.filler.has(words[from]);
	if (filler) found = found.filter(({ length, rank }) => length > 1 || rank === WHOLE);
	const pick = (some: Candidate[]) => {
		const length = Math.max(...some.map((candidate) => candidate.length));
		const longest = some.filter((candidate) => candidate.length === length);
		// An everyday word keeps its meaning beside a tag that has it for name.
		const rank = Math.max(EVERYDAY, Math.min(...longest.map((candidate) => candidate.rank)));
		return longest.filter((candidate) => candidate.rank <= rank);
	};
	const whole = found.filter(({ rank }) => rank <= PART);
	if (whole.length > 0) return pick(whole);
	const begun = found.filter(({ rank }) => rank === BEGINNING);
	if (begun.length > 0) return pick(begun);
	if (filler) return [];
	const slipped = [...(guess ? slipsAt(vocabulary, words[from], today) : []), ...found];
	return slipped.length > 0 ? pick(slipped) : [];
}

const sameFilter = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Draft {
	filters: PhraseFilters;
	rank: number;
	/** The words left for the labels. */
	left: Set<number>;
	used: Set<number>;
}

/** The words left, with the small ones between two of them: « café du port » stays whole. */
function leftText(query: string, tokens: Token[], { left, used }: Draft): string {
	const runs: string[] = [];
	let first = -1;
	let last = -1;
	const close = () => {
		if (first >= 0) runs.push(query.slice(tokens[first].start, tokens[last].end));
		first = -1;
	};
	tokens.forEach((_, i) => {
		if (used.has(i)) close();
		else if (left.has(i)) {
			if (first < 0) first = i;
			last = i;
		}
	});
	close();
	return runs.join(' ');
}

/**
 * Every meaning of `query`, the surest first. Empty when no word of it names a filter. A name half
 * typed or with a slip is a guess, so the reading that takes it as a text comes too: « transfert »
 * is one word away from « Transport ».
 */
export function readPhrase(
	query: string,
	vocabulary: PhraseVocabulary,
	today: string
): PhraseReading[] {
	const tokens = tokenize(query);
	if (tokens.length === 0 || tokens.length > MAX_PHRASE_WORDS) return [];
	const guessed = readTokens(query, tokens, vocabulary, today, true);
	if (guessed.every(({ rank }) => rank <= PART)) return guessed;
	const known = new Set(guessed.map(phraseQuery));
	const typed = readTokens(query, tokens, vocabulary, today, false);
	return [
		...guessed.slice(0, MAX_READINGS - 1),
		...typed.filter((reading) => !known.has(phraseQuery(reading)))
	].slice(0, MAX_READINGS);
}

function readTokens(
	query: string,
	tokens: Token[],
	vocabulary: PhraseVocabulary,
	today: string,
	guess: boolean
): PhraseReading[] {
	const words = tokens.map(({ word }) => word);

	/** Drafts by the word they have reached. */
	const reached: Draft[][] = words.map(() => []);
	const done: Draft[] = [];
	const put = (at: number, draft: Draft) => (reached[at] ?? done).push(draft);
	put(0, { filters: {}, rank: WHOLE, left: new Set(), used: new Set() });

	words.forEach((word, from) => {
		const drafts = reached[from].slice(0, MAX_READINGS);
		if (drafts.length === 0) return;
		const distinct = new Map<string, Candidate>();
		for (const one of bestAt(vocabulary, words, from, today, guess)) {
			const key = JSON.stringify(one.filters);
			if (one.rank < (distinct.get(key)?.rank ?? Infinity)) distinct.set(key, one);
		}
		const candidates = [...distinct.values()].slice(0, MAX_READINGS);
		for (const draft of drafts) {
			if (candidates.length === 0) {
				const left = new Set(draft.left);
				if (!vocabulary.filler.has(word)) left.add(from);
				put(from + 1, { ...draft, left });
			}
			for (const { filters, length, rank } of candidates) {
				const [kind] = Object.keys(filters) as (keyof PhraseFilters)[];
				const span = Array.from({ length }, (_, i) => from + i);
				const held = draft.filters[kind];
				// One filter of each kind: a second one is text, and shown as such.
				if (held !== undefined && !sameFilter(held, filters[kind]))
					put(from + length, { ...draft, left: new Set([...draft.left, ...span]) });
				else
					put(from + length, {
						...draft,
						filters: { ...draft.filters, ...filters },
						rank: Math.max(draft.rank, rank),
						used: new Set([...draft.used, ...span])
					});
			}
		}
	});

	const readings = new Map<string, { reading: PhraseReading; left: number }>();
	for (const draft of done) {
		if (Object.keys(draft.filters).length === 0) continue;
		const text = leftText(query, tokens, draft);
		const reading = { ...draft.filters, text, rank: draft.rank };
		const key = phraseQuery(reading);
		if (!readings.has(key)) readings.set(key, { reading, left: draft.left.size });
	}
	return [...readings.values()]
		.sort((a, b) => a.left - b.left || a.reading.rank - b.reading.rank)
		.slice(0, MAX_READINGS)
		.map(({ reading }) => reading);
}

/** The filters as the address of Transactions already spells them (`buildTransactionsHref`). */
export function phraseQuery({ text, category, period, tag, account, type }: PhraseReading): string {
	const params = new URLSearchParams();
	if (text) params.set('q', text);
	if (category) params.set('category', category.name);
	if (period) {
		params.set('from', period.from);
		params.set('to', period.to);
	}
	if (tag) params.set('tag', tag.id);
	if (account) params.set('account', account.id);
	if (type) params.set('type', type);
	return params.toString();
}
