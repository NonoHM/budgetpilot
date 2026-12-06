import { normalizeForMatch } from './normalize';

/** The rule field's own limit (`MAX_RULE_FIELD_LENGTH`), so an offer never builds a refused rule. */
const MAX_MATCH_TEXT = 80;

/** Shorter than this, a contains-match is a fragment of other words (« cb », « sas »). */
const MIN_MATCH_TEXT = 4;

/**
 * The text a rule offered after a manual correction matches on (#1521): the longest run of
 * consecutive words of the folded label, a word being a whitespace-separated token with a letter
 * and no digit, or nothing under `MIN_MATCH_TEXT` characters. Cut from the folded label as it
 * stands, separators included, because the rule matcher is a contains-match on that same folding:
 * « CB CARREFOUR 12/03 PARIS » gives « cb carrefour », which next month's row still contains, and
 * « CB 12/03 CARREFOUR » gives « carrefour », never the bare « cb ».
 *
 * shortcut: label words, not the clean payee; swap for #1520's payee key once it lands.
 */
export function ruleMatchText(label: string): string {
	const folded = normalizeForMatch(label);
	let best = '';
	let start = -1;
	let end = -1;
	const close = () => {
		const length = end - start;
		if (start >= 0 && length <= MAX_MATCH_TEXT && length > best.length)
			best = folded.slice(start, end);
		start = -1;
	};
	for (const token of folded.matchAll(/\S+/g)) {
		if (!/\p{L}/u.test(token[0]) || /\p{N}/u.test(token[0])) {
			close();
			continue;
		}
		const tokenEnd = token.index + token[0].length;
		// The rule parser collapses whitespace, so a wider gap would no longer be in the label.
		const gap = start >= 0 && folded.slice(end, token.index) !== ' ';
		if (gap || tokenEnd - start > MAX_MATCH_TEXT) close();
		if (start < 0) start = token.index;
		end = tokenEnd;
	}
	close();
	return best.length >= MIN_MATCH_TEXT ? best : '';
}
