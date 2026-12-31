import { sumIncomeAndExpense, type CategoryAllocation } from '$lib/domain/allocation';
import type { MonthIncomeExpense, ReportMonth } from '$lib/domain/incomeExpenseByMonth';

/**
 * The months of `readIncomeExpenseByMonth` added up here instead of by the database, by the period
 * report's own rule (`sumIncomeAndExpense`): what the database's sums are held to, and the months of
 * a chart in a component test.
 */
export function buildIncomeExpenseByMonth(
	allocations: ReadonlyArray<CategoryAllocation>,
	months: ReadonlyArray<ReportMonth>
): MonthIncomeExpense[] {
	return months.map((month) => ({
		...month,
		...sumIncomeAndExpense(
			allocations.filter((allocation) => allocation.date.startsWith(`${month.month}-`))
		)
	}));
}
