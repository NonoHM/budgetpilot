import { normalizeForMatch } from './normalize';

/** The rule field's own limit (`MAX_RULE_FIELD_LENGTH`), so an offer never builds a refused rule. */
const MAX_MATCH_TEXT = 80;

/**
 * The text a rule offered after a manual correction matches on (#1521): the first run of
 * consecutive words of the folded label, a word being a whitespace-separated token with a letter
 * and no digit. Cut from the folded label as it stands, separators included, because the rule
 * matcher is a contains-match on that same folding: « CB CARREFOUR 12/03 PARIS » gives
 * « cb carrefour », which the next month's row still contains.
 *
 * shortcut: label words, not the clean payee; swap for #1520's payee key once it lands.
 */
export function ruleMatchText(label: string): string {
	const folded = normalizeForMatch(label);
	let start = -1;
	let end = -1;
	for (const token of folded.matchAll(/\S+/g)) {
		const word = /\p{L}/u.test(token[0]) && !/\p{N}/u.test(token[0]);
		const tokenEnd = token.index + token[0].length;
		if (!word) {
			if (start >= 0) break;
			continue;
		}
		// The rule parser collapses whitespace, so a wider gap would no longer be in the label.
		if (start >= 0 && folded.slice(end, token.index) !== ' ') break;
		if (start < 0) start = token.index;
		if (tokenEnd - start > MAX_MATCH_TEXT) break;
		end = tokenEnd;
	}
	return end < 0 ? '' : folded.slice(start, end);
}
