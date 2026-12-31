import { categoryDisplayName } from '$lib/domain/categoryLabels';
import { isStoredRuleDirection } from '$lib/domain/ruleConditions';
import type { RuleSort } from '$lib/domain/ruleSort';
import { getLocale } from '$lib/paraglide/runtime';
import { isRuleTargetLive } from '$lib/server/categories/references';
import { creationOrder, namedPage } from '$lib/server/database/longList';
import { prisma } from '$lib/server/db';

/**
 * One page of the member's rules (#1879). The predefined ones step aside until asked for (#1295),
 * but a search reaches them: « why did this get that category? ».
 */
export function rulesPage(
	userId: string,
	asked: {
		search: string;
		page: string | null;
		perPage: number;
		sort: RuleSort;
		defaults: boolean;
	},
	/** The names of the member's categories, folded: a rule whose target is not there is paused. */
	categoryKeys: ReadonlySet<string>
) {
	const { key, dir } = asked.sort;
	const way = key === 'created' ? dir : 'desc';
	const where = {
		userId,
		...(asked.defaults || asked.search ? {} : { defaultRuleKey: null })
	};
	const collator = new Intl.Collator(getLocale(), { numeric: true, sensitivity: 'base' });
	type Name = {
		name: string;
		matchText: string;
		targetCategory: string;
		enabled: boolean;
		direction: string | null;
	};
	const rank = (rule: Name) => {
		if (!rule.enabled) return 2;
		const runs =
			isRuleTargetLive(rule.targetCategory, categoryKeys) && isStoredRuleDirection(rule.direction);
		return runs ? 0 : 1;
	};
	const orders = {
		created: undefined,
		name: (a: Name, b: Name) => collator.compare(a.name, b.name),
		category: (a: Name, b: Name) =>
			collator.compare(
				categoryDisplayName(a.targetCategory),
				categoryDisplayName(b.targetCategory)
			),
		status: (a: Name, b: Name) => rank(a) - rank(b)
	};
	const order = orders[key];
	return namedPage(asked, {
		count: (take) => prisma.categoryRule.count({ where, take }),
		names: () =>
			prisma.categoryRule.findMany({
				where,
				orderBy: creationOrder(false, way),
				select: {
					id: true,
					name: true,
					matchText: true,
					targetCategory: true,
					enabled: true,
					direction: true
				}
			}),
		textsOf: (rule) => [
			rule.name,
			rule.matchText,
			rule.targetCategory,
			categoryDisplayName(rule.targetCategory)
		],
		read: (among, window, more) =>
			prisma.categoryRule.findMany({
				where: { ...where, ...among },
				orderBy: creationOrder(more, way),
				...window,
				select: {
					id: true,
					name: true,
					matchText: true,
					targetCategory: true,
					targetNature: true,
					isRegex: true,
					enabled: true,
					defaultRuleKey: true,
					accountId: true,
					direction: true,
					amountMinMinor: true,
					amountMaxMinor: true,
					amountCurrency: true,
					amountExponent: true,
					tags: { select: { tagId: true } },
					createdAt: true,
					updatedAt: true
				}
			}),
		// Equal ones stay newest first, both ways.
		order: order && ((a, b) => (dir === 'asc' ? 1 : -1) * order(a, b))
	});
}
