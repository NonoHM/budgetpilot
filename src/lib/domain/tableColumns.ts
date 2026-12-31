import { browserCookie } from './browserCookie';

/**
 * The columns of a table a member can choose and move (#1879). The browser keeps the choice, like
 * the theme: a desktop and a laptop do not have the same room, and the server reads it before the
 * first paint.
 */
export interface ColumnRules<Key extends string> {
	/** One cookie per table. */
	readonly cookie: string;
	/** Every column, in the order of a table nobody arranged. */
	readonly all: readonly Key[];
	/** Without these a row says nothing: they move, and always show. */
	readonly fixed: readonly Key[];
	/** Offered, and not shown at first. */
	readonly extra: readonly Key[];
}

/** The columns shown, in their order. The others are hidden. */
export type ShownColumns<Key extends string> = readonly Key[];

export function restingColumns<Key extends string>({ all, extra }: ColumnRules<Key>): Key[] {
	return all.filter((key) => !extra.includes(key));
}

const same = (a: readonly string[], b: readonly string[]) => a.join() === b.join();

export function atRest<Key extends string>(shown: ShownColumns<Key>, rules: ColumnRules<Key>) {
	return same(shown, restingColumns(rules));
}

/** Shown again, a column stands after the one it follows in the table's own order. */
export function showColumn<Key extends string>(
	shown: ShownColumns<Key>,
	key: Key,
	{ all }: ColumnRules<Key>
): Key[] {
	if (shown.includes(key)) return [...shown];
	const before = all.slice(0, all.indexOf(key)).filter((other) => shown.includes(other));
	const at = before.length > 0 ? shown.indexOf(before.at(-1)!) + 1 : 0;
	return shown.toSpliced(at, 0, key);
}

export function hideColumn<Key extends string>(
	shown: ShownColumns<Key>,
	key: Key,
	{ fixed }: ColumnRules<Key>
): Key[] {
	return shown.filter((other) => other !== key || fixed.includes(key));
}

/** `index`: its place once it is taken out of the row. */
export function placeColumn<Key extends string>(
	shown: ShownColumns<Key>,
	key: Key,
	index: number
): Key[] {
	if (!shown.includes(key)) return [...shown];
	return shown.filter((other) => other !== key).toSpliced(index, 0, key);
}

/** One place earlier or later, or null at the end of the row. */
export function stepColumn<Key extends string>(
	shown: ShownColumns<Key>,
	key: Key,
	by: -1 | 1
): Key[] | null {
	const to = shown.indexOf(key) + by;
	return to < 0 || to >= shown.length ? null : placeColumn(shown, key, to);
}

/**
 * What the browser sends is a claim: a name nobody knows or a second mention is dropped, and a
 * fixed column that is missing comes back.
 */
export function parseColumns<Key extends string>(
	raw: string | undefined,
	rules: ColumnRules<Key>
): Key[] {
	const named = (raw ?? '').split('.');
	const known = [...new Set(named)].flatMap((name) => rules.all.filter((key) => key === name));
	if (known.length === 0) return restingColumns(rules);
	return rules.fixed.reduce<Key[]>((shown, key) => showColumn(shown, key, rules), known);
}

/** The resting order is kept as nothing, so a later version may give it another. */
export function columnsCookie<Key extends string>(
	shown: ShownColumns<Key>,
	rules: ColumnRules<Key>,
	secure: boolean
): string {
	return browserCookie(rules.cookie, atRest(shown, rules) ? '' : shown.join('.'), secure);
}
