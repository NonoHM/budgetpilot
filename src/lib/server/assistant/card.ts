import { money, toDecimalString, type Denomination } from '$lib/domain/money';

/**
 * ONE CARD, TWO READERS. A tool returns one structure; the screen draws it, and `CardWriter` writes
 * it for the model. Both come from the same value, so what the model is told and what the member
 * sees cannot differ.
 *
 * What came from outside is tagged, never guessed from its text:
 *
 * - `Amount`: written as a decimal, and remembered, so a sentence can be checked against it.
 * - `Outside`: a transaction label, a payee, an account name. A bank, a shop or an imported file wrote
 *   it, so the model never reads it: it gets `REF1`, and the app puts the text back in the sentence.
 * - `Named`: a category or a goal. The model needs the name to choose a filter, so it passes while it
 *   has the shape of a name (`readableName`). An import can create a category from a bank's file, so
 *   anything longer, or holding a link or a phone number, is a reference like the rest.
 */
export interface Amount extends Denomination {
	cents: number;
}
/** Where a tap on the row leads, for the window alone: `CardWriter` never writes it. The page counts as
 *  it always does, so it can list more than the row's figure: own transfers, a split purchase whole. */
interface Linked {
	href?: string;
}
export interface Outside extends Linked {
	outside: string;
}
export interface Named extends Linked {
	name: string;
	/** A category's colour on every screen, for the window alone. */
	color?: string;
}
export interface Percent {
	percent: number;
}
export type CardValue =
	| string
	| number
	| boolean
	| null
	| undefined
	| Amount
	| Outside
	| Named
	| Percent
	| readonly CardValue[]
	| { readonly [key: string]: CardValue };

export const amount = (cents: number, { currency, exponent }: Denomination): Amount => ({
	cents,
	currency,
	exponent
});
export const outside = (text: string, href?: string): Outside => ({
	outside: text,
	...(href && { href })
});
export const named = (name: string, href?: string, color?: string): Named => ({
	name,
	...(href && { href }),
	...(color && { color })
});

/** What nobody sees: joiners, direction overrides, tag letters, controls. `src/mcp/text.ts` shows
 *  them to a person; here a model reads, so they go. */
const UNSEEN = /[\p{C}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]/gu;
const NAME_MAX_CHARS = 40;
const NAME_MAX_WORDS = 5;
/** Letters, a few signs, emoji, and one short number: « Japan 2027 », « Café & restos », « Livret 2 ». */
const NAME_SHAPE =
	/^(?:[\p{L}\p{M}\p{Extended_Pictographic}\uFE0F &'’\-/(),+]|(?<!\d.*)\d{1,4}(?!\d))+$/u;

/** Text as a person sees it, on one line. */
export const visible = (text: string): string =>
	text.normalize('NFC').replace(/\s+/g, ' ').replace(UNSEEN, '').trim();

/** A name as the model may read it, or `null` when it has to be a reference: figures alone would be
 *  read as a figure, and « REF1 » as one of ours. */
export function readableName(name: string): string | null {
	const shown = visible(name);
	const fits =
		shown.length > 0 &&
		shown.length <= NAME_MAX_CHARS &&
		shown.split(' ').length <= NAME_MAX_WORDS &&
		NAME_SHAPE.test(shown) &&
		/[\p{L}\p{Extended_Pictographic}]/u.test(shown) &&
		!/ref\s*\d/i.test(shown);
	return fits ? shown : null;
}

/** What the answer may state, gathered from everything the model was told. */
export interface Facts {
	amounts: Amount[];
	/** Counts and lengths of lists. */
	counts: Set<number>;
	percents: Set<number>;
	/** Days, `2026-11-30`, and months, `2026-11`. */
	days: Set<string>;
	months: Set<string>;
	/** Names that hold a digit or another script: « Livret 2 » is no figure, and « 食費 » is a name. */
	names: Set<string>;
	references: Map<string, string>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

/** Writes every result of one question, so a payee keeps one reference from a card to the next. */
export class CardWriter {
	readonly facts: Facts = {
		amounts: [],
		counts: new Set(),
		percents: new Set(),
		days: new Set(),
		months: new Set(),
		names: new Set(),
		references: new Map()
	};
	readonly #referenceOf = new Map<string, string>();

	constructor(today: string) {
		this.#date(today);
	}

	write(value: CardValue): string {
		return JSON.stringify(this.#plain(value));
	}

	/** A category or a goal, as every result and every tool's list of choices spells it. */
	name(text: string): string {
		const shown = readableName(text);
		if (shown === null) return this.#reference(text);
		if (/\d|(?!\p{Script=Latin})\p{L}/u.test(shown)) this.facts.names.add(shown);
		return shown;
	}

	/** A period covers its months, so a sentence may name each of them. */
	#monthsBetween({ from, to }: { readonly [key: string]: CardValue }): void {
		if (typeof from !== 'string' || typeof to !== 'string') return;
		if (!DAY.test(from) || !DAY.test(to)) return;
		const at = new Date(`${from.slice(0, 7)}-01T00:00:00.000Z`);
		for (; at.toISOString().slice(0, 10) <= to; at.setUTCMonth(at.getUTCMonth() + 1)) {
			this.facts.months.add(at.toISOString().slice(0, 7));
		}
	}

	#date(text: string): void {
		if (DAY.test(text)) this.facts.days.add(text);
		if (DAY.test(text) || MONTH.test(text)) this.facts.months.add(text.slice(0, 7));
	}

	#reference(text: string): string {
		const known = this.#referenceOf.get(text);
		if (known) return known;
		const reference = `REF${this.#referenceOf.size + 1}`;
		this.#referenceOf.set(text, reference);
		this.facts.references.set(reference, text);
		return reference;
	}

	#plain(value: CardValue): unknown {
		if (typeof value === 'number') {
			this.facts.counts.add(value);
			return value;
		}
		if (typeof value === 'string') {
			this.#date(value);
			return value;
		}
		if (value === null || value === undefined || typeof value === 'boolean') return value;
		if (isList(value)) {
			this.facts.counts.add(value.length);
			return value.map((each) => this.#plain(each));
		}
		if (isAmount(value)) {
			this.facts.amounts.push(value);
			return `${toDecimalString(money(value.cents, value.currency, value.exponent))} ${value.currency}`;
		}
		if (isOutside(value)) return this.#reference(value.outside);
		if (isPercent(value)) {
			this.facts.percents.add(Math.abs(value.percent));
			return `${value.percent}%`;
		}
		if (isNamed(value)) {
			return this.name(value.name);
		}
		this.#monthsBetween(value);
		return Object.fromEntries(
			Object.entries(value).map(([key, each]) => [key, this.#plain(each)] as const)
		);
	}
}

const has = (value: object, key: string) => Object.hasOwn(value, key);
const isList = (value: CardValue): value is readonly CardValue[] => Array.isArray(value);
const isAmount = (value: object): value is Amount => has(value, 'cents') && has(value, 'exponent');
const isOutside = (value: object): value is Outside => has(value, 'outside');
const NAMED_KEYS = ['name', 'href', 'color'];
const isNamed = (value: object): value is Named =>
	has(value, 'name') && Object.keys(value).every((key) => NAMED_KEYS.includes(key));
const isPercent = (value: object): value is Percent => has(value, 'percent');
