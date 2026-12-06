import { prisma } from '$lib/server/db';
import { MAX_HISTORY_ROWS } from './history';
import { categorySetBy } from '$lib/domain/categorySetBy';
import { normalizeForMatch } from '$lib/domain/normalize';
import { ruleMatchText } from '$lib/domain/ruleFromCorrection';
import { isRuleTargetLive, readCategoryNameKeys } from '$lib/server/categories/references';
import {
	RULE_MATCH_SELECT,
	ROW_MATCH_SELECT,
	applyCategoryRules,
	findMatchingCategoryRule,
	parseCategoryRuleInput,
	previewCategoryRules
} from './rules';

export type RuleOffer = { transactionId: string; matchText: string; category: string };

/**
 * The rule offered after a manual correction (#1521), or null. Everything is read from the stored
 * row under `userId`: the client names only the row, so no client text reaches a rule.
 *
 * Offered only when the row's pin was set by the member, its label yields a match text, no
 * enabled live rule already files that label (checked on the row WITHOUT its pin, since the
 * matcher skips pinned rows), and the member's own rows containing that text do not already sit
 * in two categories: a generic text (« vir sepa ») filed both ways proves two answers, so it is
 * refused rather than guessed (AGENTS.md, « a property that changes how values are read »).
 */
export async function findRuleOffer(
	userId: string,
	transactionId: string
): Promise<RuleOffer | null> {
	const row = await prisma.transaction.findFirst({
		where: { id: transactionId, userId },
		select: {
			...ROW_MATCH_SELECT,
			manualCategoryKey: true,
			manualCategorySource: true,
			manualCategorySourceKey: true
		}
	});
	if (!row?.manualCategory || categorySetBy(row) !== 'member') return null;
	const matchText = ruleMatchText(row.label);
	// The parser's own refusals (a `<`, a control character) end the offer here, not at the create.
	if (!matchText || !ruleInput(matchText, row.manualCategory).ok) return null;

	const [rules, categoryNameKeys] = await Promise.all([
		prisma.categoryRule.findMany({
			where: { userId, enabled: true },
			orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
			select: RULE_MATCH_SELECT
		}),
		readCategoryNameKeys(prisma, userId)
	]);
	// A category deleted since the save would give a rule paused at birth.
	if (!isRuleTargetLive(row.manualCategory, categoryNameKeys)) return null;
	const live = rules.filter((rule) => isRuleTargetLive(rule.targetCategory, categoryNameKeys));
	if (findMatchingCategoryRule({ ...row, manualCategory: null }, live)) return null;

	// Read last, so a save a rule already covers skips the widest read.
	const memberRows = await prisma.transaction.findMany({
		where: { userId, manualCategorySource: 'member' },
		orderBy: [{ date: 'desc' }, { id: 'desc' }],
		take: MAX_HISTORY_ROWS,
		select: {
			label: true,
			manualCategoryKey: true,
			manualCategorySource: true,
			manualCategorySourceKey: true
		}
	});
	const filedUnder = new Set(
		memberRows
			.filter(
				(r) => categorySetBy(r) === 'member' && normalizeForMatch(r.label).includes(matchText)
			)
			.map((r) => r.manualCategoryKey)
	);
	if (filedUnder.size > 1) return null;

	return { transactionId: row.id, matchText, category: row.manualCategory };
}

/** Creates the offered rule, re-derived on the server, and counts the past rows it alone would file. */
export async function createRuleFromCorrection(
	userId: string,
	transactionId: string
): Promise<{ ruleId: string; pastCount: number } | null> {
	const offer = await findRuleOffer(userId, transactionId);
	if (!offer) return null;
	const parsed = ruleInput(offer.matchText, offer.category);
	if (!parsed.ok) return null;
	const rule = await prisma.categoryRule.create({
		data: { userId, ...parsed.value },
		select: { id: true }
	});
	const { count } = await previewCategoryRules(userId, { onlyRuleId: rule.id });
	return { ruleId: rule.id, pastCount: count };
}

/** Files the past rows the member's rule wins; null when the rule is not theirs. */
export async function applyRuleToPast(userId: string, ruleId: string): Promise<number | null> {
	const rule = await prisma.categoryRule.findFirst({
		where: { id: ruleId, userId },
		select: { id: true }
	});
	if (!rule) return null;
	return applyCategoryRules(userId, { onlyRuleId: rule.id });
}

/** The rule a matched text and a category make: enabled, not a regex, named after its text. */
export function ruleInput(matchText: string, category: string) {
	return parseCategoryRuleInput({
		name: matchText,
		matchText,
		targetCategory: category,
		targetNature: '',
		enabled: true,
		isRegex: false
	});
}
