import type { FlowDirection } from '$lib/domain/forecast';
import * as m from '$lib/paraglide/messages';

/** « Expense » or « Income », wherever a member types an amount: the choice carries the sign. */
export const flowDirectionOptions = (): { value: FlowDirection; label: string }[] => [
	{ value: 'expense', label: m.transactions_type_expense() },
	{ value: 'income', label: m.nature_income() }
];
