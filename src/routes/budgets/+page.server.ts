import { userFacingErrorMessage } from '$lib/server/errors';
import { fail, isHttpError, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { money, toInputValue, type Denomination } from '$lib/domain/money';
import { getLocale } from '$lib/paraglide/runtime';
import {
	deleteBudget,
	getCurrentMonth,
	readBudgetCategoryOptions,
	readCurrentMonthSpending,
	readMonthlyBudgets,
	saveBudget,
	spentCentsFor,
	updateBudget
} from '$lib/server/budget/dashboard';
import {
	countLeftOutBudgets,
	countForeignTransactions,
	totalsCurrency
} from '$lib/server/money/totalsCurrency';
import { NOTHING_LEFT_OUT } from '$lib/domain/leftOut';
import { mergeCoverage } from '$lib/server/money/conversion';
import type { PageServerLoad } from './$types';
import { logSensitiveCreate, logSensitiveDelete } from '$lib/server/logging/data';

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	const currency = await totalsCurrency(user.id);
	const month = getCurrentMonth();
	const [monthYear, monthNumber] = month.split('-').map(Number);
	const [budgets, categoryOptions, spending, categories, leftOutBudgets] = await Promise.all([
		readMonthlyBudgets(user.id, month),
		readBudgetCategoryOptions(user.id),
		readCurrentMonthSpending(user.id),
		prisma.category.findMany({
			where: { userId: user.id },
			select: { name: true }
		}),
		countLeftOutBudgets(user.id, currency)
	]);
	// #313, #1453: the month's spend is in the base (converted at each row's date), the budgets too;
	// count what was converted or left out. From the
	// earliest month a carry reads (#1456), since a spend left out there changes what is carried.
	const earliest = budgets.reduce(
		(first, budget) =>
			budget.carryFromMonth && budget.carryFromMonth < first ? budget.carryFromMonth : first,
		month
	);
	const leftOutTransactions = await countForeignTransactions(
		user.id,
		{
			date: {
				gte: new Date(`${earliest}-01T00:00:00.000Z`),
				lt: new Date(Date.UTC(monthYear, monthNumber, 1))
			}
		},
		currency
	);

	return {
		budgets: budgets.map((budget) => ({
			...budget,
			amountEuros: formatBudgetInput(budget.amountCents, currency),
			// Through `spentCentsFor`, never `spending.get(...)`: the map is keyed on the FOLDED
			// category name, and a raw lookup here is what made this page report 70,00 € against
			// the dashboard's 74,50 € for the same budget in the same month.
			spentCents: spentCentsFor(spending, budget.categoryName)
		})),
		categoryOptions,
		categories,
		currentMonth: month,
		// A budget is in the base only and never converted (#1453 R3): left out and counted.
		...mergeCoverage(leftOutTransactions, { converted: NOTHING_LEFT_OUT, leftOut: leftOutBudgets })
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
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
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
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}

		return { success: m.budgets_success_updated() };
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
