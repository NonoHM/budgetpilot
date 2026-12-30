import type { BalanceAlert, ConsentAlert } from './alerts';

/**
 * What the dashboard asks the member to settle (#1880): one list, one line per thing, each with the
 * action that settles it. A bank access and a low balance are the very alerts of the Alerts page
 * (`inbox.ts`), so the two never follow different rules.
 */
export interface BudgetTodo {
	kind: 'budget';
	category: string;
	status: 'over_budget' | 'near_limit';
	spentCents: number;
	limitCents: number;
	/** Days left in the month, today included. */
	remainingDays: number;
}

export interface ChangedChargeTodo {
	kind: 'changed-charge';
	label: string;
	date: string;
	amountCents: number;
	usualMinCents: number;
	usualMaxCents: number;
	usualCount: number;
	/** The member's own transaction ids, linked as `?ids=` so no merchant string reaches a URL. */
	transactionIds: string[];
}

export interface UnusualSpendingTodo {
	kind: 'unusual-spending';
	category: string;
	currentCents: number;
	/** The median month of the last `baselineMonths`, all of which had spending (#1021). */
	baselineCents: number;
	baselineMonths: number;
	increasePercentage: number;
}

export interface ClassifyTodo {
	kind: 'classify';
	count: number;
}

/** Only while the bills card, which already says it, is hidden (#1882). */
export interface LateBillsTodo {
	kind: 'late-bills';
	count: number;
}

export type Todo =
	| ConsentAlert
	| BalanceAlert
	| BudgetTodo
	| LateBillsTodo
	| ChangedChargeTodo
	| UnusualSpendingTodo
	| ClassifyTodo;

/** What is broken or overspent, then what is about to be, then what is worth a look. */
const URGENCY = [
	'consent:ended',
	'balance',
	'budget:over_budget',
	'late-bills',
	'consent:soon',
	'budget:near_limit',
	'changed-charge',
	'unusual-spending',
	'classify'
] as const;

function urgency(todo: Todo): number {
	switch (todo.kind) {
		case 'consent':
			return URGENCY.indexOf(`consent:${todo.state}`);
		case 'budget':
			return URGENCY.indexOf(`budget:${todo.status}`);
		default:
			return URGENCY.indexOf(todo.kind);
	}
}

/** Most urgent first; two of the same urgency keep the order they came in. */
export function sortTodos(todos: readonly Todo[]): Todo[] {
	return [...todos].sort((a, b) => urgency(a) - urgency(b));
}

export function withLateBills(todos: readonly Todo[], count: number): Todo[] {
	return sortTodos(count > 0 ? [...todos, { kind: 'late-bills', count }] : todos);
}
