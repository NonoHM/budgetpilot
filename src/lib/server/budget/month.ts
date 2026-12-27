import { totalsCurrency, countForeignTransactions } from '$lib/server/money/totalsCurrency';
import { transactionKindWhere } from '$lib/server/transactions/where';
import {
	carriedSince,
	getCurrentMonth,
	readCurrentMonthSpending,
	readMonthlyBudgets,
	readOtherCurrencyBudgets,
	spentCentsFor
} from './dashboard';

/** The current month's budgets with what is spent and left out: /budgets and the API (#1523). */
export async function readBudgetMonth(userId: string) {
	const currency = await totalsCurrency(userId);
	const month = getCurrentMonth();
	const [monthYear, monthNumber] = month.split('-').map(Number);
	const [budgets, otherBudgets, spending] = await Promise.all([
		readMonthlyBudgets(userId, month),
		readOtherCurrencyBudgets(userId, currency),
		readCurrentMonthSpending(userId)
	]);
	// #313, #1453: the month's spend is in the base (converted at each row's date); count what was
	// converted or left out. Expense rows only, the one kind a figure here reads (#1495), from the
	// earliest month a carry reads (#1456), since a spend left out there changes what is carried.
	const coverage = await countForeignTransactions(
		userId,
		{
			AND: [
				transactionKindWhere('expense'),
				{
					date: {
						gte: new Date(`${carriedSince(budgets, month) ?? month}-01T00:00:00.000Z`),
						lt: new Date(Date.UTC(monthYear, monthNumber, 1))
					}
				}
			]
		},
		currency
	);
	return {
		month,
		currency,
		budgets: budgets.map((budget) => ({
			...budget,
			// Through `spentCentsFor`, never `spending.get(...)`: the map is keyed on the FOLDED
			// category name, and a raw lookup here is what made this page report 70,00 € against
			// the dashboard's 74,50 € for the same budget in the same month.
			spentCents: spentCentsFor(spending, budget.categoryName)
		})),
		// Listed apart in their own currency (#1478, #1564), so the notice does not count them too.
		otherBudgets,
		coverage
	};
}
