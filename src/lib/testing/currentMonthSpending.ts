import {
	getCurrentMonth,
	readSpendingByMonth,
	type CategorySpending
} from '$lib/server/budget/dashboard';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';

/** What /budgets reads as spent this month, for a test that looks at one category's figure. */
export async function readCurrentMonthSpending(userId: string): Promise<CategorySpending> {
	const month = getCurrentMonth();
	const [year, monthNumber] = month.split('-').map(Number);
	const byMonth = await readSpendingByMonth(
		userId,
		new Date(`${month}-01T00:00:00.000Z`),
		new Date(Date.UTC(year, monthNumber, 1)),
		await totalsCurrency(userId)
	);
	return byMonth.get(month) ?? new Map();
}
