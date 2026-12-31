import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { TRANSACTION_NATURES } from '$lib/domain/transaction';
import {
	applyCategoryRules,
	applyRuleToPast,
	parseCategoryRuleInput,
	previewCategoryRules,
	resolveRuleConditions
} from '$lib/server/categorization/rules';
import { restoreMissingDefaultRules } from '$lib/server/categorization/defaultRules';
import { isRuleTargetLive, toCategoryNameKeys } from '$lib/server/categories/references';
import { requireUser } from '$lib/server/auth';
import { deleteRuleWithin } from '$lib/server/categorization/deleteRule';
import { withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { normalizeId } from '$lib/server/transactions/where';
import type { PageServerLoad } from './$types';
import { COUNTED_ROWS } from '$lib/domain/paging';
import { parseRowsPerPage, ROWS_PER_PAGE_COOKIE } from '$lib/domain/rowsPerPage';
import { RULE_SORT } from '$lib/domain/ruleSort';
import { parseTableSort } from '$lib/domain/tableSort';
import { rulesPage } from '$lib/server/categorization/rulesPage';
import { askedOf } from '$lib/server/database/longList';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveCreate, logSensitiveDelete } from '$lib/server/logging/data';
import { pruneOrphanTags } from '$lib/server/tags/service';
import { displayAccountName } from '$lib/server/accounts/projection';
import type { Denomination } from '$lib/domain/money';
import { isStoredRuleDirection, RULE_CONDITION_ANY } from '$lib/domain/ruleConditions';
import {
	acceptRuleSuggestion,
	dismissRuleSuggestion,
	loadRuleSuggestions
} from '$lib/server/categorization/ruleSuggestions';
import { MAX_TAGS_PER_TRANSACTION } from '$lib/domain/tags';

export const load: PageServerLoad = async ({ locals, url, cookies }) => {
	const user = requireUser(locals.user);
	const size = parseRowsPerPage(cookies.get(ROWS_PER_PAGE_COOKIE));
	const defaults = url.searchParams.get('defaults') === '1';
	const categories = await prisma.category.findMany({
		where: { userId: user.id },
		select: { name: true }
	});

	// #161: a rule whose target no longer resolves to one of the user's categories is PAUSED. It
	// keeps its row and its pattern and does not fire, and this is where the user finds out.
	//
	// Derived here rather than read from a column, for the reasons `references.ts` sets out: the
	// verdict is recomputed on every render, so recreating a category resumes its rules and no
	// stored sentence can outlive the fact it describes. Free, because `categories` is loaded above
	// anyway to populate the target picker.
	//
	// Sent as a resolved boolean rather than left to the component: the fold is `computeNameKey`,
	// a server concern that has to agree with `renameCategoryReferences`, and a page that
	// re-derived it from `categories` in the browser would be the retyped-oracle shape.
	const categoryNameKeys = toCategoryNameKeys(categories);
	const [{ rows: rules, paging }, ruleCount, preview, accounts, tags, suggestions] =
		await Promise.all([
			rulesPage(
				user.id,
				{
					...askedOf(url),
					perPage: size,
					sort: parseTableSort(url.searchParams.get('sort'), RULE_SORT),
					defaults
				},
				categoryNameKeys
			),
			prisma.categoryRule.count({ where: { userId: user.id }, take: COUNTED_ROWS }),
			url.searchParams.get('preview') === '1'
				? previewCategoryRules(user.id)
				: Promise.resolve(null),
			prisma.account.findMany({
				where: { userId: user.id },
				orderBy: { name: 'asc' },
				select: {
					id: true,
					name: true,
					nameKey: true,
					source: true,
					institution: true,
					currency: true,
					exponent: true
				}
			}),
			prisma.tag.findMany({
				where: { userId: user.id },
				orderBy: { name: 'asc' },
				select: { id: true, name: true, colorToken: true }
			}),
			loadRuleSuggestions(user.id)
		]);

	return {
		paging,
		size,
		defaults,
		/** Every rule, the predefined ones too: what a search looks through. */
		ruleCount,
		// Field by field, never `...rule`: the money-column extension leaves a symbol key on the row,
		// which page data cannot serialise (#1478).
		rules: rules.map((rule) => ({
			id: rule.id,
			name: rule.name,
			matchText: rule.matchText,
			targetCategory: rule.targetCategory,
			targetNature: rule.targetNature,
			isRegex: rule.isRegex,
			enabled: rule.enabled,
			defaultRuleKey: rule.defaultRuleKey,
			accountId: rule.accountId,
			direction: rule.direction,
			amountMinMinor: rule.amountMinMinor,
			amountMaxMinor: rule.amountMaxMinor,
			amountCurrency: rule.amountCurrency,
			amountExponent: rule.amountExponent,
			tagIds: rule.tags.map((link) => link.tagId),
			paused: !isRuleTargetLive(rule.targetCategory, categoryNameKeys),
			// #1615: the matcher skips such a rule, so the row has to say it does not run.
			unknownDirection: !isStoredRuleDirection(rule.direction),
			createdAt: rule.createdAt.toISOString(),
			updatedAt: rule.updatedAt.toISOString()
		})),
		categories,
		natureOptions: TRANSACTION_NATURES,
		preview,
		// Projected here: the manual bucket's stored name is a lookup key, never shown (#1457).
		accounts: accounts.map((account) => ({
			id: account.id,
			name: displayAccountName(account),
			currency: account.currency,
			exponent: account.exponent
		})),
		tags,
		suggestions
	};
};

export const actions: Actions = {
	create: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const parsed = parseCategoryRuleInput({
			name: getFormValue(formData, 'name'),
			matchText: getFormValue(formData, 'matchText'),
			targetCategory: getFormValue(formData, 'targetCategory'),
			targetNature: getFormValue(formData, 'targetNature'),
			enabled: getFormValue(formData, 'enabled') !== 'off',
			isRegex: getFormValue(formData, 'isRegex') === 'true'
		});

		if (!parsed.ok) return fail(400, { error: parsed.error });
		const conditions = await readConditions(user.id, formData);
		if (!conditions.ok) return conditions.failure;
		const { tagIds, ...columns } = conditions.value;

		await prisma.categoryRule.create({
			data: {
				userId: user.id,
				...parsed.value,
				...columns,
				tags: { create: tagIds.map((tagId) => ({ tagId })) }
			}
		});
		logSensitiveCreate(user.id, 'create_rule');

		return { success: m.rules_success_created() };
	},
	toggle: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));
		const enabled = getFormValue(formData, 'enabled') === 'true';
		if (!id) return fail(400, { error: m.rules_error_invalid() });

		const result = await prisma.categoryRule.updateMany({
			where: { id, userId: user.id },
			data: { enabled }
		});
		if (result.count === 0) {
			logReferenceRefused(user.id, 'rule');
			return fail(404, { error: m.rules_error_not_found() });
		}

		return { success: enabled ? m.rules_success_enabled() : m.rules_success_disabled() };
	},
	delete: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));
		if (!id) return fail(400, { error: m.rules_error_invalid() });

		const prunedTags = await withConcurrentWriteRetry(() =>
			prisma.$transaction((tx) => deleteRuleWithin(tx, user.id, id))
		);
		if (prunedTags === null) {
			logReferenceRefused(user.id, 'rule');
			return fail(404, { error: m.rules_error_not_found() });
		}
		logSensitiveDelete(user.id, 'delete_rule');
		if (prunedTags > 0) logSensitiveDelete(user.id, prunedTags, 'prune_tags');

		return { success: m.rules_success_deleted() };
	},
	update: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));
		if (!id) return fail(400, { error: m.rules_error_invalid() });

		const parsed = parseCategoryRuleInput({
			name: getFormValue(formData, 'name'),
			matchText: getFormValue(formData, 'matchText'),
			targetCategory: getFormValue(formData, 'targetCategory'),
			targetNature: getFormValue(formData, 'targetNature'),
			enabled: true,
			isRegex: getFormValue(formData, 'isRegex') === 'true'
		});

		if (!parsed.ok) return fail(400, { error: parsed.error });
		// The posted id is resolved first, so a refused update creates none of the posted tags.
		const current = await prisma.categoryRule.findFirst({
			where: { id, userId: user.id },
			select: {
				amountCurrency: true,
				amountExponent: true,
				tags: { select: { tagId: true } }
			}
		});
		if (!current) {
			logReferenceRefused(user.id, 'rule');
			return fail(404, { error: m.rules_error_not_found() });
		}
		const { amountCurrency, amountExponent } = current;
		const conditions = await readConditions(
			user.id,
			formData,
			amountCurrency !== null && amountExponent !== null
				? { currency: amountCurrency, exponent: amountExponent }
				: null
		);
		if (!conditions.ok) return conditions.failure;
		const { tagIds, ...columns } = conditions.value;

		const result = await prisma.$transaction(async (tx) => {
			const updated = await tx.categoryRule.updateMany({
				where: { id, userId: user.id },
				data: {
					...columns,
					name: parsed.value.name,
					matchText: parsed.value.matchText,
					targetCategory: parsed.value.targetCategory,
					targetNature: parsed.value.targetNature,
					isRegex: parsed.value.isRegex,
					// Editing a predefined rule freezes it as a custom rule (same logic as
					// renaming a category): never re-seeded or overwritten by "Restore" again.
					defaultRuleKey: null
				}
			});
			// Only once the userId-scoped update has found the rule: a posted id is a claim, and the
			// link delete is scoped through the rule's owner as well.
			if (updated.count === 1) {
				await tx.categoryRuleTag.deleteMany({ where: { ruleId: id, rule: { userId: user.id } } });
				if (tagIds.length > 0) {
					await tx.categoryRuleTag.createMany({
						data: tagIds.map((tagId) => ({ ruleId: id, tagId }))
					});
				}
			}
			return updated;
		});
		if (result.count === 0) {
			logReferenceRefused(user.id, 'rule');
			return fail(404, { error: m.rules_error_not_found() });
		}
		// A tag the edit took off goes if nothing else carries it; the prune spares one in use.
		await pruneOrphanTags(
			user.id,
			current.tags.map((link) => link.tagId).filter((tagId) => !tagIds.includes(tagId))
		);

		// #1619: the rows this rule already filed, and those it now wins, are offered in one tap. The
		// tags this edit added are the only ones that reach the rows it already filed.
		const before = new Set(current.tags.map((link) => link.tagId));
		const addedTagIds = tagIds.filter((tagId) => !before.has(tagId));
		const { count: pastCount } = await previewCategoryRules(user.id, {
			onlyRuleId: id,
			addedTagIds
		});
		return { success: m.rules_success_updated(), editedRule: { id, pastCount, addedTagIds } };
	},
	applyRuleToPast: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const ruleId = normalizeId(getFormValue(formData, 'ruleId'));
		if (!ruleId) return fail(400, { error: m.rules_error_invalid() });
		// Claims too: kept only where the member's rule carries them (applyRuleToPast).
		const addedTagIds = formData
			.getAll('tagId')
			.slice(0, MAX_TAGS_PER_TRANSACTION)
			.map((value) => (typeof value === 'string' ? normalizeId(value) : ''))
			.filter((value) => value !== '');
		const appliedCount = await applyRuleToPast(user.id, ruleId, addedTagIds);
		if (appliedCount === null) {
			logReferenceRefused(user.id, 'rule');
			return fail(404, { error: m.rules_error_not_found() });
		}
		return {
			success:
				appliedCount === 1
					? m.rules_applied_past_one()
					: m.rules_applied_past_many({ count: appliedCount }),
			appliedCount
		};
	},
	apply: async ({ locals }) => {
		const user = requireUser(locals.user);
		const updated = await applyCategoryRules(user.id);

		return { success: m.rules_success_applied({ count: updated }) };
	},
	// #1521: the posted text only selects among the member's own suggestions, recomputed here, so
	// a text that is not one (stale, double tap, anyone else's) is refused before any write.
	acceptSuggestion: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const matchText = getFormValue(await request.formData(), 'matchText');
		const accepted = await acceptRuleSuggestion(user.id, matchText);
		if (!accepted) return fail(409, { error: m.rules_suggestions_gone() });
		logSensitiveCreate(user.id, 'create_rule');
		return {
			success: `${m.rules_success_created()} ${m.rules_success_applied({ count: accepted.appliedCount })}`,
			appliedCount: accepted.appliedCount
		};
	},
	dismissSuggestion: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const matchText = getFormValue(await request.formData(), 'matchText');
		if (!(await dismissRuleSuggestion(user.id, matchText)))
			return fail(409, { error: m.rules_suggestions_gone() });
		return { dismissed: true };
	},
	restoreDefaults: async ({ locals }) => {
		const user = requireUser(locals.user);
		const created = await restoreMissingDefaultRules(user.id);
		logSensitiveCreate(user.id, 'restore_default_rules');
		return {
			success:
				created > 0
					? m.rules_success_defaults_restored({ count: created })
					: m.rules_success_defaults_all_present()
		};
	}
};

async function readConditions(
	userId: string,
	formData: FormData,
	storedDenomination: Denomination | null = null
) {
	const resolved = await resolveRuleConditions(userId, {
		storedDenomination,
		accountId: anyAsEmpty(getFormValue(formData, 'accountId')),
		direction: anyAsEmpty(getFormValue(formData, 'direction')),
		amountMin: getFormValue(formData, 'amountMin'),
		amountMax: getFormValue(formData, 'amountMax'),
		// Newline separated, as the tag picker posts it (a name may hold a comma).
		tagNames: getFormValue(formData, 'tags').split('\n')
	});
	if (resolved.ok) return resolved;
	if (resolved.status === 400) {
		return { ok: false as const, failure: fail(400, { error: resolved.error }) };
	}
	logReferenceRefused(userId, resolved.reference);
	return { ok: false as const, failure: fail(404, { error: m.rules_error_reference_not_found() }) };
}

/** The form's « any account » and « both » post this word, so the select shows them as chosen. */
function anyAsEmpty(value: string): string {
	return value === RULE_CONDITION_ANY ? '' : value;
}

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}
