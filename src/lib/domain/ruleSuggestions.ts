import { normalizeForMatch } from './normalize';
import { ruleMatchText } from './ruleFromCorrection';

/** A row whose category the member set: its label and the category's name and key. */
export type SuggestionMemberRow = { label: string; category: string; categoryKey: string };
/** Any row carrying a category of its own, whoever set it and whether or not it still exists. */
export type SuggestionPinnedRow = { label: string; categoryKey: string | null };

export type RuleSuggestion = {
	matchText: string;
	category: string;
	categoryKey: string;
	/** Open rows (no category of their own, no rule filing them) that contain the text. */
	count: number;
};

/** A habit, not one correction: one correction is the transaction panel's offer (#1521 part 1). */
const MIN_MEMBER_ROWS = 2;
/** Progressive disclosure: the box shows the few that matter most. */
export const MAX_SUGGESTIONS = 5;
/**
 * Texts examined, the most repeated first. Bounds the contains-scans to this many times the rows
 * read, on every /rules load and post (ASVS 5.0.0 v5.0.0-15.2.2, security review of #1521).
 */
export const MAX_CANDIDATES = 50;

/** Folded and whitespace-collapsed, the form a stored non-regex rule text is matched in. */
const fold = (text: string) => normalizeForMatch(text).replace(/\s+/g, ' ').trim();

/**
 * Rules suggested on /rules from the member's own corrections (#1521, part 2). No model.
 *
 * A candidate text is `ruleMatchText` of at least two member-set rows, the same text the panel
 * offers, the `MAX_CANDIDATES` most repeated only. It is suggested when EVERY member and pinned
 * row containing it sits in that one category (a rule files future rows unattended, so a text filed two ways proves two answers;
 * any pin counts, a pre-#1013 one, an accepted proposal, a rule's, one on a deleted category),
 * the caller's parser accepts it, no existing rule holds that text (a disabled one is the member's
 * « no »), the member has not dismissed it, and at least one open row contains it. Largest first.
 *
 * Contains-match on the folded label, as the rule matcher reads a non-regex rule, so `count` is
 * the rows the rule would file when the caller passes only rows no live rule files today.
 */
export function suggestRules(input: {
	memberRows: readonly SuggestionMemberRow[];
	pinnedRows: readonly SuggestionPinnedRow[];
	openLabels: readonly string[];
	ruleTexts: readonly string[];
	dismissed: readonly string[];
	/** The server's rule parser: a text it refuses would be a suggestion every tap refuses. */
	isValidText: (matchText: string, category: string) => boolean;
	/** The box shows `MAX_SUGGESTIONS`; an accept looks past it, so a reordering never refuses a tap. */
	limit?: number;
}): RuleSuggestion[] {
	const members = input.memberRows.map((row) => ({ ...row, folded: normalizeForMatch(row.label) }));
	const pinned = input.pinnedRows.map((row) => ({ ...row, folded: normalizeForMatch(row.label) }));
	const open = input.openLabels.map((label) => normalizeForMatch(label));
	const held = new Set(input.ruleTexts.map(fold));
	const dismissed = new Set(input.dismissed);

	// A habit is a text at least two member rows yield as their own: one linear pass, then only the
	// most repeated are scanned.
	const yields = new Map<string, number>();
	for (const row of members) {
		const text = ruleMatchText(row.label);
		if (text) yields.set(text, (yields.get(text) ?? 0) + 1);
	}
	const texts = [...yields]
		// Held and dismissed texts are dropped before the cap, so they never take a slot.
		.filter(([text, rows]) => rows >= MIN_MEMBER_ROWS && !held.has(text) && !dismissed.has(text))
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, MAX_CANDIDATES)
		.map(([text]) => text);
	const suggestions: RuleSuggestion[] = [];
	for (const matchText of texts) {
		const filed = members.filter((row) => row.folded.includes(matchText));
		const { category, categoryKey } = filed[0];
		if (filed.some((row) => row.categoryKey !== categoryKey)) continue;
		if (pinned.some((row) => row.folded.includes(matchText) && row.categoryKey !== categoryKey))
			continue;
		if (!input.isValidText(matchText, category)) continue;
		const count = open.filter((label) => label.includes(matchText)).length;
		if (count > 0) suggestions.push({ matchText, category, categoryKey, count });
	}
	return suggestions
		.sort((a, b) => b.count - a.count || a.matchText.localeCompare(b.matchText))
		.slice(0, input.limit ?? MAX_SUGGESTIONS);
}
