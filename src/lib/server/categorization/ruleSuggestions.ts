import { prisma } from '$lib/server/db';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { categorySetBy } from '$lib/domain/categorySetBy';
import { MAX_SUGGESTIONS, suggestRules, type RuleSuggestion } from '$lib/domain/ruleSuggestions';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { isRuleTargetLive, toCategoryNameKeys } from '$lib/server/categories/references';
import { MAX_HISTORY_ROWS } from './history';
import { ruleInput } from './ruleFromCorrection';
import {
	RULE_MATCH_SELECT,
	ROW_MATCH_SELECT,
	applyCategoryRules,
	findMatchingCategoryRule
} from './rules';

/**
 * The rules suggested on /rules (#1521, part 2), every read under `userId`.
 *
 * shortcut: the newest `MAX_HISTORY_ROWS` member, pinned and open rows bound the reads, as for the
 * history proposals. Past that, `count` can be lower than the rows the accept files (it files
 * every open row the rule wins and reports that number), and a pin older than the bound filed
 * elsewhere does not make the text ambiguous.
 */
export async function loadRuleSuggestions(
	userId: string,
	limit = MAX_SUGGESTIONS
): Promise<RuleSuggestion[]> {
	const [categories, rules, dismissed, memberRows, pinnedRows, openRows] = await Promise.all([
		prisma.category.findMany({ where: { userId }, select: { name: true } }),
		prisma.categoryRule.findMany({
			where: { userId },
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
			select: RULE_MATCH_SELECT
		}),
		prisma.dismissedRuleSuggestion.findMany({ where: { userId }, select: { matchText: true } }),
		prisma.transaction.findMany({
			where: { userId, manualCategorySource: 'member' },
			orderBy: [{ date: 'desc' }, { id: 'desc' }],
			take: MAX_HISTORY_ROWS,
			select: {
				label: true,
				manualCategoryKey: true,
				manualCategorySource: true,
				manualCategorySourceKey: true
			}
		}),
		// Every pin, whoever set it: any of them filed elsewhere makes the text ambiguous.
		prisma.transaction.findMany({
			where: { userId, manualCategory: { not: null } },
			orderBy: [{ date: 'desc' }, { id: 'desc' }],
			take: MAX_HISTORY_ROWS,
			select: { label: true, manualCategoryKey: true }
		}),
		// The rows `applyCategoryRules` scans: no category of their own and no split.
		prisma.transaction.findMany({
			where: { userId, manualCategory: null, splits: { none: {} } },
			orderBy: [{ date: 'desc' }, { id: 'desc' }],
			take: MAX_HISTORY_ROWS,
			select: ROW_MATCH_SELECT
		})
	]);

	// A pin on a deleted category, or on the sentinel, suggests nothing: its rule would be paused.
	const sentinelKey = computeNameKey(UNCLASSIFIED_CATEGORY);
	const nameByKey = new Map(
		categories
			.map((category) => [computeNameKey(category.name), category.name] as const)
			.filter(([key]) => key !== sentinelKey)
	);
	const categoryNameKeys = toCategoryNameKeys(categories);
	const live = rules.filter(
		(rule) => rule.enabled && isRuleTargetLive(rule.targetCategory, categoryNameKeys)
	);

	return suggestRules({
		memberRows: memberRows.flatMap((row) => {
			const category = row.manualCategoryKey ? nameByKey.get(row.manualCategoryKey) : undefined;
			return categorySetBy(row) === 'member' && category && row.manualCategoryKey
				? [{ label: row.label, category, categoryKey: row.manualCategoryKey }]
				: [];
		}),
		pinnedRows: pinnedRows.map((row) => ({ label: row.label, categoryKey: row.manualCategoryKey })),
		openLabels: openRows
			.filter((row) => !findMatchingCategoryRule(row, live))
			.map((row) => row.label),
		ruleTexts: rules.filter((rule) => !rule.isRegex).map((rule) => rule.matchText),
		dismissed: dismissed.map((row) => row.matchText),
		isValidText: (matchText, category) => ruleInput(matchText, category).ok,
		limit
	});
}

/** The member's own current suggestion for that text, or null: the posted text only selects. */
async function ownSuggestion(userId: string, matchText: string) {
	const suggestions = await loadRuleSuggestions(userId, Infinity);
	return suggestions.find((suggestion) => suggestion.matchText === matchText) ?? null;
}

/** Creates the suggested rule and files the open rows it wins; null when it is not suggested. */
export async function acceptRuleSuggestion(
	userId: string,
	matchText: string
): Promise<{ appliedCount: number } | null> {
	const suggestion = await ownSuggestion(userId, matchText);
	if (!suggestion) return null;
	const parsed = ruleInput(suggestion.matchText, suggestion.category);
	if (!parsed.ok) return null;
	const rule = await prisma.categoryRule.create({
		data: { userId, ...parsed.value },
		select: { id: true }
	});
	return { appliedCount: await applyCategoryRules(userId, { onlyRuleId: rule.id }) };
}

/** Stops suggesting a rule for the text; false when it is not suggested. */
export async function dismissRuleSuggestion(userId: string, matchText: string): Promise<boolean> {
	const suggestion = await ownSuggestion(userId, matchText);
	if (!suggestion) return false;
	// A suggestion is never a dismissed text, so this only races a double tap: a duplicate row.
	await prisma.dismissedRuleSuggestion.create({
		data: { userId, matchText: suggestion.matchText }
	});
	return true;
}
