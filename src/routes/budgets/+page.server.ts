import { userFacingErrorMessage } from '$lib/server/errors';
import { fail, isHttpError, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { money, toInputValue, type Denomination } from '$lib/domain/money';
import { getLocale } from '$lib/paraglide/runtime';
import {
	BudgetExistsError,
	deleteBudget,
	readBudgetCategoryOptions,
	saveBudget,
	updateBudget
} from '$lib/server/budget/dashboard';
import { readBudgetMonth } from '$lib/server/budget/month';
import type { PageServerLoad } from './$types';
import { logSensitiveCreate, logSensitiveDelete } from '$lib/server/logging/data';
import { applyBudgetProposals, readBudgetProposals } from '$lib/server/budget/prefill';
import { DEFAULT_PREFILL_WINDOW, parsePrefillWindow } from '$lib/domain/budgetPrefill';

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const [{ month, currency, budgets, otherBudgets, coverage }, categoryOptions, categories] =
		await Promise.all([
			readBudgetMonth(user.id),
			readBudgetCategoryOptions(user.id),
			prisma.category.findMany({
				where: { userId: user.id },
				select: { name: true }
			})
		]);
	// #1522: the proposal on request (`?fill=`), and unasked on a page with nothing listed yet.
	const requested = parsePrefillWindow(url.searchParams.get('fill'));
	const listed = budgets.length > 0 || otherBudgets.length > 0;
	const prefillWindow = requested ?? (listed ? null : DEFAULT_PREFILL_WINDOW);

	return {
		budgets: budgets.map((budget) => ({
			...budget,
			amountEuros: formatBudgetInput(budget.amountCents, currency)
		})),
		otherBudgets,
		categoryOptions,
		categories,
		currentMonth: month,
		prefill: prefillWindow
			? {
					window: prefillWindow,
					requested: requested !== null,
					...(await readBudgetProposals(user.id, prefillWindow))
				}
			: null,
		...coverage
	};
};

export const actions: Actions = {
	create: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		try {
			await saveBudget(user.id, {
				category: getFormValue(formData, 'category'),
				limit: getFormValue(formData, 'amount'),
				carry: getFormValue(formData, 'carry')
			});
			logSensitiveCreate(user.id, 'save_budget');
		} catch (caught) {
			return saveFailure(caught);
		}

		return { success: m.budgets_success_created() };
	},
	update: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		try {
			await updateBudget(user.id, getFormValue(formData, 'id'), {
				category: getFormValue(formData, 'category'),
				limit: getFormValue(formData, 'amount'),
				carry: getFormValue(formData, 'carry')
			});
		} catch (caught) {
			return saveFailure(caught);
		}

		return { success: m.budgets_success_updated() };
	},
	fill: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const window = parsePrefillWindow(getFormValue(formData, 'months'));
		// Each pick is `<cents shown>:<current limit shown, or new>:<category name>`; the server checks
		// all three against its own proposal.
		const posted = formData.getAll('pick');
		const picks = posted.flatMap((value) => {
			const match =
				typeof value === 'string' ? /^(\d{1,15}):(new|\d{1,15}):(.+)$/s.exec(value) : null;
			return match
				? [
						{
							categoryName: match[3],
							proposedCents: Number(match[1]),
							currentCents: match[2] === 'new' ? null : Number(match[2])
						}
					]
				: [];
		});
		// `fill` tags the failure, so the page shows it in the proposal and nowhere else.
		if (!window || picks.length !== posted.length) {
			return fail(400, { error: m.budgets_error_generic(), fill: true });
		}

		try {
			const count = await applyBudgetProposals(user.id, window, picks);
			return { success: m.budgets_prefill_success({ count }) };
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught), fill: true });
		}
	},
	delete: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();

		try {
			await deleteBudget(user.id, getFormValue(formData, 'id'));
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}
		logSensitiveDelete(user.id, 'delete_budget');

		return { success: m.budgets_success_deleted() };
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

/** A create or an edit that failed. A budget in the way comes with its id, so the page can open it. */
function saveFailure(caught: unknown) {
	if (caught instanceof BudgetExistsError) {
		return fail(409, {
			error: caught.message,
			...(caught.budgetId ? { existingBudgetId: caught.budgetId } : {})
		});
	}
	return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
}

function getErrorMessage(caught: unknown): string {
	// Was the literal 'Validation invalide', byte-identical to the catalogue's own
	// `budgets_error_generic` — so an English user was shown French on the one path that reached
	// it. Same class as the import layer's rendered French (#304), found by the same sweep.
	return userFacingErrorMessage(caught, m.budgets_error_generic());
}

function getErrorStatus(caught: unknown): number {
	return isHttpError(caught) ? caught.status : 400;
}

/** In the totals pair, the one every budget on this page is read in (#313, #1451). */
function formatBudgetInput(amountCents: number, currency: Denomination): string {
	return toInputValue(money(amountCents, currency.currency, currency.exponent), getLocale());
}
