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

/** Folded and whitespace-collapsed, the form a stored non-regex rule text is matched in. */
const fold = (text: string) => normalizeForMatch(text).replace(/\s+/g, ' ').trim();

/**
 * Rules suggested on /rules from the member's own corrections (#1521, part 2). No model.
 *
 * A candidate text is `ruleMatchText` of a member-set row, the same text the panel offers. It is
 * suggested when at least two member rows contain it, EVERY pinned row containing it sits in that
 * one category (a rule files future rows unattended, so a text filed two ways proves two answers;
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
}): RuleSuggestion[] {
	const members = input.memberRows.map((row) => ({ ...row, folded: normalizeForMatch(row.label) }));
	const pinned = input.pinnedRows.map((row) => ({ ...row, folded: normalizeForMatch(row.label) }));
	const open = input.openLabels.map((label) => normalizeForMatch(label));
	const held = new Set(input.ruleTexts.map(fold));
	const dismissed = new Set(input.dismissed);

	const texts = new Set(members.map((row) => ruleMatchText(row.label)).filter(Boolean));
	const suggestions: RuleSuggestion[] = [];
	for (const matchText of texts) {
		if (held.has(matchText) || dismissed.has(matchText)) continue;
		const filed = members.filter((row) => row.folded.includes(matchText));
		if (filed.length < MIN_MEMBER_ROWS) continue;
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
		.slice(0, MAX_SUGGESTIONS);
}
