import { normalizeForMatch } from './normalize';

/** How a label answers a query, best first. `null`: it does not. */
export type MatchRank = 0 | 1 | 2 | 3;

const NOT_A_WORD = /[^\p{L}\p{N}]+/u;

function rankWord(word: string, label: string, keywords: readonly string[]): MatchRank | null {
	if (label.startsWith(word)) return 0;
	if (label.split(NOT_A_WORD).some((part) => part.startsWith(word))) return 1;
	if (label.includes(word)) return 2;
	// From the start of a keyword only: inside one, the reader could not see why the line is there.
	return keywords.some((keyword) => keyword.startsWith(word)) ? 3 : null;
}

/**
 * Every word of the query has to be found, in any order, accents and case aside. The rank is the
 * worst of its words: « password » named by the label goes before a page that only lists it.
 */
export function rankMatch(query: string, label: string, keywords = ''): MatchRank | null {
	const wanted = normalizeForMatch(query);
	if (wanted === '') return null;
	const folded = normalizeForMatch(label);
	if (folded.startsWith(wanted)) return 0;
	const words = normalizeForMatch(keywords).split(NOT_A_WORD);
	let worst: MatchRank = 0;
	for (const word of wanted.split(/\s+/)) {
		const rank = rankWord(word, folded, words);
		if (rank === null) return null;
		if (rank > worst) worst = rank;
	}
	return worst;
}

export interface Ranked<T> {
	items: T[];
	best: MatchRank;
}

/** The first `limit` items that answer, best first, their own order kept between equals. */
export function rankAll<T>(
	query: string,
	items: readonly T[],
	read: (item: T) => { label: string; keywords?: string },
	limit: number
): Ranked<T> | null {
	const found = items
		.map((item) => {
			const { label, keywords } = read(item);
			return { item, rank: rankMatch(query, label, keywords) };
		})
		.filter((hit): hit is { item: T; rank: MatchRank } => hit.rank !== null)
		.sort((a, b) => a.rank - b.rank)
		.slice(0, limit);
	return found.length === 0 ? null : { items: found.map(({ item }) => item), best: found[0].rank };
}
