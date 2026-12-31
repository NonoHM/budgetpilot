import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import {
	monthlyEquivalentCents,
	prefillChoices,
	prefillMonths,
	proposeBudgetCents,
	type BudgetProposal,
	type PrefillChoice,
	type PrefillWindow
} from '$lib/domain/budgetPrefill';
import { maxMinorUnits, MAX_MANUAL_AMOUNT_MAJOR } from '$lib/domain/money';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { normalizeForMatch } from '$lib/domain/normalize';
import { resolveCategoryByName } from '$lib/server/categories/resolve';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { liveExpenseFlowsWindow, loadLiveExpenseFlows } from '$lib/server/upcoming-bills/service';
import {
	getCurrentMonth,
	normalizeBudgetCategoryName,
	readBudgetCategoryOptions,
	readFirstTransactionDate,
	readMonthlyBudgets,
	readOtherCurrencyBudgets,
	saveBudgetLimits,
	shareDashboardReads,
	spentCentsFor,
	type BudgetLimit
} from './dashboard';
import { logSensitiveCreate } from '$lib/server/logging/data';
import { prisma } from '$lib/server/db';
import { BUDGET_NATURES, countsInBudgetByNature } from '$lib/server/transactions/nature';
import {
	buildTransactionWhere,
	resolveUncategorizedCategoryId,
	transactionKindWhere
} from '$lib/server/transactions/where';

/**
 * « Fill from history » (#1522): a limit per category from the last `window` full months and the
 * member's live recurring payments, in the base. Left out: a category already at its proposal, one
 * holding a budget in another currency (base only, #746 R3), and one whose nature is not spending
 * or a fee, since a budget on it would make the dashboard count its transfers (`nature.ts`).
 */
export async function readBudgetProposals(
	userId: string,
	window: PrefillWindow
): Promise<{
	/** The full months averaged, newest first: the page names them, and says why a list is empty. */
	months: string[];
	choices: PrefillChoice[];
	/** Expenses of those months with no category, so in no proposal (#1787). */
	uncategorizedCount: number;
	proposals: BudgetProposal[];
}> {
	const currentMonth = getCurrentMonth();
	const [currency, firstDate] = await Promise.all([
		totalsCurrency(userId),
		readFirstTransactionDate(userId)
	]);
	const months = prefillMonths(currentMonth, window, firstDate);
	const from = new Date(`${months.at(-1) ?? currentMonth}-01T00:00:00.000Z`);
	const to = new Date(`${currentMonth}-01T00:00:00.000Z`);
	// The months averaged are among those the recurring payments are looked for in: one read (#1907).
	const reads = shareDashboardReads(userId, liveExpenseFlowsWindow());
	const [spending, uncategorizedCount, flows, names, budgets, otherBudgets, natures] =
		await Promise.all([
			reads.spendingByMonth(userId, from, to, currency),
			countUncategorizedExpenses(userId, from, to),
			loadLiveExpenseFlows(userId, reads.readRange),
			readBudgetCategoryOptions(userId),
			// What is carried is not shown here, so no spend is read for it.
			readMonthlyBudgets(userId, currentMonth, async () => new Map()),
			readOtherCurrencyBudgets(userId, currency),
			prisma.categoryNatureMapping.findMany({
				where: { userId },
				select: { categoryName: true, nature: true }
			})
		]);
	// Folded as the spend map is (`spentCentsFor`), so a flow and its category always meet.
	const recurring = new Map<string, number>();
	for (const flow of flows) {
		const key = normalizeForMatch(flow.category);
		const cents = monthlyEquivalentCents(flow.averageAmountCents, flow.cadence);
		recurring.set(key, (recurring.get(key) ?? 0) + cents);
	}
	const current = new Map(budgets.map((budget) => [computeNameKey(budget.categoryName), budget]));
	const skipped = new Set(
		[...otherBudgets, ...natures.filter((row) => !countsInBudgetByNature(row.nature))].map((row) =>
			computeNameKey(row.categoryName)
		)
	);
	// The « To classify » pile, however an import spelled it: it is counted as left out instead.
	skipped.add(computeNameKey(UNCLASSIFIED_CATEGORY));
	const ceilingCents = maxMinorUnits(MAX_MANUAL_AMOUNT_MAJOR, currency);

	const proposals: BudgetProposal[] = [];
	const seen = new Set<string>();
	for (const categoryName of names) {
		const key = computeNameKey(categoryName);
		// Only a name the manual form would save as it is, so the save writes the spelling shown.
		if (!isSavableAsIs(categoryName) || seen.has(key) || skipped.has(key)) continue;
		seen.add(key);
		const proposal = proposeBudgetCents({
			monthlySpendCents: months.map((month) =>
				spentCentsFor(spending.get(month) ?? new Map(), categoryName)
			),
			recurringCents: recurring.get(normalizeForMatch(categoryName)) ?? 0,
			exponent: currency.exponent,
			ceilingCents
		});
		const budget = current.get(key);
		if (!proposal || budget?.amountCents === proposal.proposedCents) continue;
		proposals.push({
			// The spelling the budget already has, so the row reads as the budget it changes.
			categoryName: budget?.categoryName ?? categoryName,
			currentCents: budget?.amountCents ?? null,
			carries: budget?.carryFromMonth != null,
			...proposal
		});
	}
	return {
		months,
		choices: prefillChoices(currentMonth, firstDate),
		uncategorizedCount,
		proposals
	};
}

/**
 * The « To classify » pile between two dates, less what is not spending: income, a leg of a linked
 * transfer, and a row the member marked as something else. A count, so a row with no exchange rate
 * is in it too.
 */
async function countUncategorizedExpenses(userId: string, from: Date, to: Date): Promise<number> {
	const pile = buildTransactionWhere({
		userId,
		type: 'classify',
		category: '',
		from,
		to,
		importBatchId: '',
		uncategorizedCategoryId: await resolveUncategorizedCategoryId(userId)
	});
	return prisma.transaction.count({
		where: {
			AND: [
				pile,
				transactionKindWhere('expense'),
				{ transferPairId: null },
				{ OR: [{ natureManual: null }, { natureManual: { in: [...BUDGET_NATURES] } }] }
			]
		}
	});
}

/** The manual form's own check, asked without its refusal: a refused name is skipped, not fatal. */
function isSavableAsIs(categoryName: string): boolean {
	try {
		return normalizeBudgetCategoryName(categoryName) === categoryName;
	} catch {
		return false;
	}
}

/**
 * Saves the ticked categories at the amount the SERVER recomputes. The client posts each name with
 * the amount and the current limit it was shown, a claim checked against this member's proposal: a
 * name outside it, or a figure that moved since (an import, a new month, a budget set in another
 * tab, #1561), refuses the whole post before anything is written, so nothing is saved that the
 * member did not see. Returns how many budgets were saved.
 */
export async function applyBudgetProposals(
	userId: string,
	window: PrefillWindow,
	picked: readonly Pick<BudgetProposal, 'categoryName' | 'proposedCents' | 'currentCents'>[]
): Promise<number> {
	if (picked.length === 0) throw error(400, m.budgets_prefill_error_none());
	// Found before the proposals are read, so that a rename in between is seen (#1837).
	const categories = await prisma.category.findMany({
		where: { userId },
		select: { id: true, name: true }
	});
	const categoryIds = new Map(categories.map(({ id, name }) => [computeNameKey(name), id]));
	const proposals = new Map(
		(await readBudgetProposals(userId, window)).proposals.map((row) => [
			computeNameKey(row.categoryName),
			row
		])
	);
	const chosen = new Map<string, BudgetProposal>();
	for (const pick of picked) {
		const key = computeNameKey(pick.categoryName);
		const row = proposals.get(key);
		if (row?.proposedCents !== pick.proposedCents || row.currentCents !== pick.currentCents) {
			throw error(400, m.budgets_prefill_error_changed());
		}
		chosen.set(key, row);
	}
	const currency = await totalsCurrency(userId);
	const limits: BudgetLimit[] = [];
	for (const [key, { categoryName, proposedCents, currentCents }] of chosen) {
		// Only a name that transactions are pinned to can have no category yet.
		const categoryId =
			categoryIds.get(key) ?? (await resolveCategoryByName(userId, categoryName)).id;
		limits.push({ categoryId, categoryName, limitCents: proposedCents, currentCents });
	}
	await saveBudgetLimits(userId, limits, currency);
	for (const _ of limits) logSensitiveCreate(userId, 'save_budget');
	return chosen.size;
}
