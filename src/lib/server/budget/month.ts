import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import {
	getCurrentMonth,
	readMonthlyBudgets,
	readOtherCurrencyBudgets,
	readSpendingAndCoverage,
	spentCentsFor
} from './dashboard';

/** The current month's budgets with what is spent and left out: /budgets and the API (#1523). */
export async function readBudgetMonth(userId: string) {
	const currency = await totalsCurrency(userId);
	const month = getCurrentMonth();
	const [monthYear, monthNumber] = month.split('-').map(Number);
	const nextMonth = new Date(Date.UTC(monthYear, monthNumber, 1));
	// One read for the month, for what earlier months carry into it (#1456) and for the notice, so a
	// spend left out of any of them is counted (#313, #1453, #1495). Expense rows only, the one kind
	// a figure here reads. The budgets come first: they say from which month a carry reads.
	let read: ReturnType<typeof readSpendingAndCoverage> | undefined;
	const readFrom = (from: Date) =>
		(read ??= readSpendingAndCoverage(userId, from, nextMonth, currency));
	const budgets = await readMonthlyBudgets(
		userId,
		month,
		async (_reader, from) => (await readFrom(from)).byMonth
	);
	const [{ byMonth, coverage }, otherBudgets] = await Promise.all([
		readFrom(new Date(`${month}-01T00:00:00.000Z`)),
		readOtherCurrencyBudgets(userId, currency)
	]);
	const spending = byMonth.get(month) ?? new Map();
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
