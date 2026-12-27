import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { TRANSACTION_NATURES, type TransactionNature } from '$lib/domain/transaction';
import { requireUser } from '$lib/server/auth';
import { readCategoryColors } from '$lib/server/categories/colors';
import { prisma } from '$lib/server/db';
import { restoreMissingDefaultCategories } from '$lib/server/categories/defaults';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import {
	readCategoryNatureMappings,
	InvalidCategoryNatureInputError,
	saveCategoryNatureMapping,
	deleteCategoryNatureMapping
} from '$lib/server/transactions/nature';
import { normalizeId } from '$lib/server/transactions/where';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { findCategoryByTypedName, isReservedCategoryName } from '$lib/server/categories/nameMatch';
import { renameCategoryReferences } from '$lib/server/categories/references';
import {
	countTransactionsInCategory,
	readEffectiveCategoryCounts
} from '$lib/server/categories/effectiveCount';
import { planDefaultCategoryRenames } from '$lib/server/categories/renamePrompt';
import type { PageServerLoad } from './$types';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveCreate, logSensitiveDelete } from '$lib/server/logging/data';

export type CategoryRow = {
	id: string;
	name: string;
	transactionCount: number;
	/**
	 * Rules that target this category and would be paused by deleting it (#161).
	 *
	 * Counted for the confirmation dialog, which has to state the consequence before the action
	 * rather than after: the query that finds them has to exist either way, and this is the only
	 * moment the user has the context to react.
	 */
	pausedRuleCount: number;
	/** Deleting the category deletes its budget too, so the dialog says it first (#1562). */
	hasBudget: boolean;
	nature: TransactionNature | null;
	mappingId: string | null;
};

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);

	const [categories, mappings, rules, dismissal, effectiveCounts, budgets] = await Promise.all([
		prisma.category.findMany({
			where: { userId: user.id },
			orderBy: { name: 'asc' },
			// No `_count.transactions`: the count is the EFFECTIVE category, which needs the folded
			// key of the NAME to resolve `manualCategory` — see readEffectiveCategoryCounts.
			select: {
				id: true,
				name: true
			}
		}),
		readCategoryNatureMappings(user.id),
		// #161: the delete dialog states the consequence BEFORE the action, so it needs to know how
		// many rules each category would pause. Read once for the page and folded into a count per
		// key, rather than a query per category: the user is thinking about transactions when they
		// delete a category, not about a rule they wrote three months ago, and the dialog is the
		// only moment they hold both.
		//
		// `CategoryRule` only. The legacy `CategorizationRule` does not pause, because its target is
		// a name the import CREATES if it is absent rather than a reference to an existing row (run,
		// not read: see the import route's own tests), so it cannot dangle.
		prisma.categoryRule.findMany({
			where: { userId: user.id },
			select: { targetCategory: true }
		}),
		prisma.user.findUnique({
			where: { id: user.id },
			select: { categoryRenamePromptDismissedAt: true }
		}),
		// Neither of its two groupBy queries depends on the category list — only the final mapping
		// does — so it joins the fan-out rather than waiting for it.
		readEffectiveCategoryCounts(user.id),
		prisma.monthlyBudget.findMany({
			where: { userId: user.id },
			select: { categoryNameKey: true }
		})
	]);
	const budgetKeys = new Set(budgets.map((budget) => budget.categoryNameKey));

	const mappingByName = new Map(mappings.map((m) => [m.categoryName, m]));

	// Folded with `computeNameKey` and never compared as raw text: a rule stored as "loisirs"
	// belongs to the "Loisirs" being deleted, exactly as `renameCategoryReferences` treats it, and
	// a SQL equality here would answer differently on MariaDB than on SQLite and PostgreSQL.
	const ruleCountByKey = new Map<string, number>();
	for (const rule of rules) {
		const key = computeNameKey(rule.targetCategory);
		ruleCountByKey.set(key, (ruleCountByKey.get(key) ?? 0) + 1);
	}

	const categoryRows: CategoryRow[] = categories.map((cat) => {
		const mapping = mappingByName.get(cat.name) ?? null;
		return {
			id: cat.id,
			name: cat.name,
			transactionCount: effectiveCounts.get(cat.id) ?? 0,
			pausedRuleCount: ruleCountByKey.get(computeNameKey(cat.name)) ?? 0,
			hasBudget: budgetKeys.has(computeNameKey(cat.name)),
			nature: mapping ? mapping.nature : null,
			mappingId: mapping ? mapping.id : null
		};
	});

	// #162's offer, computed here rather than stored anywhere. It reads the request's locale, so it
	// has to be built per request; that is the same property that makes it correct after the user
	// changes language in `/settings`. See server/categories/renamePrompt.ts.
	//
	// The dismissal is the one half that is stored, and it is applied LAST, after the plan is built.
	// Ordering it this way keeps the plan itself honest: it is what the offer WOULD be, so a spec
	// can assert the plan without having to arrange a user who has never dismissed anything.
	const renamePlan = planDefaultCategoryRenames(categories);
	const renamePrompt =
		dismissal?.categoryRenamePromptDismissedAt || renamePlan.proposals.length === 0
			? null
			: {
					count: renamePlan.proposals.length,
					blockedByExistingName: renamePlan.blockedByExistingName
				};

	return {
		categories: categoryRows,
		categoryColors: await readCategoryColors(user.id),
		natureOptions: TRANSACTION_NATURES,
		renamePrompt
	};
};

export const actions: Actions = {
	createCategory: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const name = getFormValue(formData, 'name').trim().replace(/\s+/g, ' ');

		if (!name || name.length > 80) return fail(400, { error: m.categories_error_invalid_name() });
		if (isReservedCategoryName(name))
			return fail(400, { error: m.categories_error_reserved_name() });

		// Compared against every name the user can SEE, not only the ones stored — see
		// server/categories/nameMatch.ts for why those differ and what it cost. The unique
		// constraint on (userId, nameKey) still backs the stored half of this and is what makes
		// it true under a race; it cannot back the displayed half, because a locale-dependent
		// key has no business in a column.
		const clash = findCategoryByTypedName(name, await readCategoryNames(user.id));
		if (clash) return fail(400, { error: duplicateError(clash) });

		try {
			await prisma.category.create({
				data: { userId: user.id, name, nameKey: computeNameKey(name) }
			});
			logSensitiveCreate(user.id, 'create_category');
		} catch (err: unknown) {
			if (isPrismaUniqueError(err)) return fail(400, { error: m.categories_error_duplicate() });
			throw err;
		}

		return { success: m.categories_success_created() };
	},

	renameCategory: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));
		const newName = getFormValue(formData, 'newName').trim().replace(/\s+/g, ' ');

		if (!id) return fail(400, { error: m.categories_error_invalid() });
		if (!newName || newName.length > 80)
			return fail(400, { error: m.categories_error_invalid_name() });
		if (isReservedCategoryName(newName))
			return fail(400, { error: m.categories_error_reserved_name() });

		const cat = await prisma.category.findFirst({ where: { id, userId: user.id } });
		if (!cat) {
			logReferenceRefused(user.id, 'category');
			return fail(404, { error: m.categories_error_not_found() });
		}
		if (cat.name === UNCLASSIFIED_CATEGORY) {
			return fail(400, { error: m.categories_error_rename_unclassified() });
		}

		const oldKey = computeNameKey(cat.name);
		const newKey = computeNameKey(newName);

		const others = (await readCategoryNames(user.id)).filter((other) => other.id !== id);
		const clash = findCategoryByTypedName(newName, others);
		if (clash) return fail(400, { error: duplicateError(clash) });

		try {
			await prisma.$transaction(async (tx) => {
				// `defaultKey` is deliberately NOT written, where this used to set it to null.
				//
				// That write was the old model's whole hinge: renaming froze the name as free text
				// and stopped the row being translated, so a category was seeded-and-translated
				// until the first rename and ordinary afterwards. Since #162 it is ordinary from
				// the start, so there is no state to leave and the column is a tombstone nothing
				// reads (see prisma/schema.prisma). Clearing it here would be a write whose only
				// effect is to look meaningful to the next reader.
				await tx.category.update({
					where: { id },
					data: { name: newName, nameKey: newKey }
				});
				// The category's name is a foreign key in five other columns; they all move here, in
				// this transaction. See categories/references.ts for which, and for the 0-cents
				// budget figure that a partial rename produced.
				await renameCategoryReferences(tx, { userId: user.id, oldKey, newName, newKey });
			});
		} catch (err: unknown) {
			if (isPrismaUniqueError(err)) return fail(400, { error: m.categories_error_duplicate() });
			throw err;
		}

		return { success: m.categories_success_renamed() };
	},

	/**
	 * Accepts #162's offer: renames every seeded category still stored under its original name into
	 * the language this request is being rendered in.
	 *
	 * ONE TRANSACTION FOR THE WHOLE SET, and that is the load-bearing decision. Each rename moves
	 * the row plus the five columns that reference it by text, and a rename that moved the category
	 * and not its budget is exactly the defect that produced the 0-cents figure #157 fixed. Doing
	 * twelve of those as twelve independent transactions would make a failure halfway leave the user
	 * with a set of categories in two languages and no way to tell which half moved.
	 *
	 * It takes NO id list from the form. The plan is recomputed here from the database and the
	 * current locale, so a stale page, a replayed POST or a hand-edited payload cannot rename
	 * anything the server would not have offered on its own. That also makes the action naturally
	 * idempotent: run it twice and the second run finds an empty plan.
	 */
	adoptDefaultNames: async ({ locals }) => {
		const user = requireUser(locals.user);

		const categories = await prisma.category.findMany({
			where: { userId: user.id },
			select: { id: true, name: true }
		});
		const plan = planDefaultCategoryRenames(categories);
		if (plan.proposals.length === 0) {
			return fail(400, { error: m.categories_rename_prompt_nothing() });
		}

		try {
			await prisma.$transaction(async (tx) => {
				for (const proposal of plan.proposals) {
					const oldKey = computeNameKey(proposal.currentName);
					const newKey = computeNameKey(proposal.proposedName);
					await tx.category.update({
						where: { id: proposal.id },
						data: { name: proposal.proposedName, nameKey: newKey }
					});
					// The same helper the single-category rename calls, for the same reason: the
					// category's name is a foreign key in five other columns and they move with it.
					await renameCategoryReferences(tx, {
						userId: user.id,
						oldKey,
						newName: proposal.proposedName,
						newKey
					});
				}
			});
		} catch (err: unknown) {
			if (isPrismaUniqueError(err)) return fail(400, { error: m.categories_error_duplicate() });
			throw err;
		}

		const renamed = plan.proposals.length;
		const success =
			renamed === 1
				? m.categories_rename_prompt_success_one()
				: m.categories_rename_prompt_success({ count: renamed });
		if (plan.blockedByExistingName === 0) return { success };

		// Stated rather than swallowed. A count that silently disagrees with what the banner offered
		// is the shape this project keeps closing: the user counted the categories they expected to
		// move, and the ones that did not have a reason they can act on.
		const blocked =
			plan.blockedByExistingName === 1
				? m.categories_rename_prompt_blocked_one()
				: m.categories_rename_prompt_blocked({ count: plan.blockedByExistingName });
		return { success: `${success} ${blocked}` };
	},

	/**
	 * Declines #162's offer, permanently.
	 *
	 * The one piece of this feature that is stored, because it is the one piece that is a fact about
	 * the past rather than a verdict on the present. Everything else is recomputed per request; see
	 * the docstring on User.categoryRenamePromptDismissedAt.
	 */
	dismissRenamePrompt: async ({ locals }) => {
		const user = requireUser(locals.user);

		await prisma.user.update({
			where: { id: user.id },
			data: { categoryRenamePromptDismissedAt: new Date() }
		});

		return { dismissed: true };
	},

	deleteCategory: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const id = normalizeId(getFormValue(formData, 'id'));

		if (!id) return fail(400, { error: m.categories_error_invalid() });

		const cat = await prisma.category.findFirst({ where: { id, userId: user.id } });
		if (!cat) {
			logReferenceRefused(user.id, 'category');
			return fail(404, { error: m.categories_error_not_found() });
		}
		if (cat.name === UNCLASSIFIED_CATEGORY) {
			return fail(400, { error: m.categories_error_delete_unclassified() });
		}

		// REFUSED, not repointed, and this is a deliberate departure from how the parent rows below
		// are handled. `TransactionSplit.categoryId` has no cascade from `Category` (deleting a
		// category must never delete money), so an untreated delete fails on the foreign key — but
		// the symmetrical repair, sending the parts to "Non catégorisé" as the transactions go, is
		// worse than the crash: a part may never carry the sentinel (replaceSplits refuses it on
		// input), and a répartie transaction is excluded from the "à classer" pile, so those cents
		// would end up uncategorised AND absent from the one screen that exists to find
		// uncategorised money. Refusing is reversible by the user; that state is not.
		const splitCount = await prisma.transactionSplit.count({
			// Scoped through the category's own owner: `id` is client-supplied, and this count decides
			// whether an action is refused, so an unscoped read would answer questions about another
			// account's data.
			where: { categoryId: id, category: { userId: user.id } }
		});
		if (splitCount > 0) {
			return fail(400, {
				// Explicit `_one`/`_many` selection, the convention this repo already uses (see
				// pluralTx in categories/+page.svelte): Paraglide compiles the two suffixes to two
				// separate functions rather than a pluralising one.
				error:
					splitCount > 1
						? m.categories_error_delete_used_by_splits_many({ count: splitCount })
						: m.categories_error_delete_used_by_splits_one({ count: splitCount }),
				// The refusal must be ACTIONABLE, not merely correct. A count alone tells the user
				// they are blocked without telling them where to look — the /upcoming-bills empty
				// state that recommended the one action which could not help. `?category=` now matches
				// a PART's category (OD-1, same PR), so this link resolves to exactly the
				// transactions the count is about. It ships with OD-1 rather than after it, because a
				// link that resolves to an empty list is worse than no link at all.
				// One field carrying both halves rather than two that can disagree — an href with no
				// label renders an empty link, and a label with no href renders nothing at all.
				errorLink: {
					href: `/transactions?category=${encodeURIComponent(cat.name)}`,
					label: m.categories_error_delete_used_by_splits_link()
				}
			});
		}

		// The same read the page's count comes from, so the message and the screen cannot disagree.
		// This used to be `count({ categoryId: id })` while the transaction below ALSO cleared every
		// `manualCategoryKey` row — so it destroyed exactly what it had not counted, and then
		// reported the count. Measured: eleven categorisations gone under « Catégorie supprimée. »
		const txCount = await countTransactionsInCategory(user.id, cat.id);

		const fallback = await resolveCategoryByName(user.id, UNCLASSIFIED_CATEGORY);
		const deletedKey = computeNameKey(cat.name);

		const [, , , deletedBudgets] = await prisma.$transaction([
			prisma.transaction.updateMany({
				where: { categoryId: id, userId: user.id },
				data: { categoryId: fallback.id }
			}),
			// Keyed, like the rename above: a budget or a pin written as "courses" belongs to
			// the "Courses" being deleted and must not survive it.
			prisma.transaction.updateMany({
				where: { userId: user.id, manualCategoryKey: deletedKey },
				data: manualCategoryUpdate(null, null)
			}),
			prisma.categoryNatureMapping.deleteMany({
				where: { userId: user.id, categoryNameKey: deletedKey }
			}),
			prisma.monthlyBudget.deleteMany({
				where: { userId: user.id, categoryNameKey: deletedKey }
			}),
			prisma.category.delete({ where: { id } })
		]);
		logSensitiveDelete(user.id, 'delete_category');

		// The message says the transactions are no longer in this category, and deliberately does NOT
		// name where each one landed: there are TWO populations and they do not go to the same place.
		// A row that pointed here through `categoryId` is repointed to "Non categorise"; a row that
		// was PINNED here through `manualCategory` has its pin cleared and falls back to its own
		// `categoryId`, which is whatever the import assigned and is usually a different category
		// entirely. The old wording named "Non categorise" for both, which sent the user looking for
		// rows that are not there.
		const deleted =
			deletedBudgets.count > 0
				? m.categories_success_deleted_with_budget()
				: m.categories_success_deleted();
		if (txCount === 0) return { success: deleted };
		const detached =
			txCount === 1
				? m.categories_success_detached_one({ count: txCount })
				: m.categories_success_detached_many({ count: txCount });
		return { success: `${deleted} ${detached}` };
	},

	updateNature: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const categoryName = getFormValue(formData, 'categoryName').trim();
		const nature = getFormValue(formData, 'nature').trim();
		const mappingId = getFormValue(formData, 'mappingId').trim();

		if (!categoryName) return fail(400, { error: m.categories_error_invalid() });

		const cat = await prisma.category.findFirst({
			where: { userId: user.id, nameKey: computeNameKey(categoryName) }
		});
		if (!cat) {
			logReferenceRefused(user.id, 'category');
			return fail(404, { error: m.categories_error_not_found() });
		}

		if (!nature) {
			// The answer is the same whether the mapping resolved or not, so the line is the only trace
			// of one that did not; a malformed id gets that same answer and the same line (L4a).
			if (mappingId) {
				if (await deleteCategoryNatureMapping(user.id, mappingId)) {
					logSensitiveDelete(user.id, 'delete_nature_mapping');
				} else {
					logReferenceRefused(user.id, 'nature_mapping');
				}
			}
			return { success: m.categories_success_nature_reset() };
		}

		try {
			await saveCategoryNatureMapping(user.id, { categoryName, nature });
		} catch (err: unknown) {
			// Only the rejected-input case. Anything else is a failed write, and telling the user
			// their nature was invalid would send them rechecking a form that was fine.
			if (!(err instanceof InvalidCategoryNatureInputError)) throw err;
			return fail(400, { error: m.categories_error_invalid_nature() });
		}

		return { success: m.categories_success_nature_updated() };
	},

	restoreDefaults: async ({ locals }) => {
		const user = requireUser(locals.user);
		const created = await restoreMissingDefaultCategories(user.id);
		// Every press: `created` counts the missing categories, and the natures can be written without one.
		logSensitiveCreate(user.id, 'restore_default_categories');
		return {
			success:
				created > 0
					? m.categories_success_defaults_restored({ count: created })
					: m.categories_success_defaults_all_present()
		};
	}
};

type NamedCategory = { id: string; name: string };

/**
 * The whole list, because the check folds both sides through `computeNameKey` and a folded key
 * cannot be turned into a `where` clause. The unique constraint on `(userId, nameKey)` is what
 * makes the answer true under a race; this read is what makes the REFUSAL legible.
 */
function readCategoryNames(userId: string): Promise<NamedCategory[]> {
	return prisma.category.findMany({
		where: { userId },
		select: { id: true, name: true }
	});
}

/**
 * Names the blocking row, which since #162 is simply its stored name.
 *
 * This function used to resolve a label, because the row the user could SEE and the string in the
 * column were different things: told "this name already exists" while nothing on screen carried
 * it, a user had no way to find what was blocking them, which is exactly the state an English
 * instance was in when the blocking row read "Groceries" and was stored as "Alimentation". The
 * two are now the same string, so the indirection is gone rather than fixed.
 */
function duplicateError(clash: NamedCategory): string {
	return m.categories_error_duplicate_named({ name: clash.name });
}

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

function isPrismaUniqueError(err: unknown): boolean {
	return (
		typeof err === 'object' &&
		err !== null &&
		'code' in err &&
		(err as { code: string }).code === 'P2002'
	);
}
