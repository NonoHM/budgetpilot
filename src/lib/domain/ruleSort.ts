import type { TableSort, TableSortRules } from './tableSort';

/** `created` is the order of a list nobody sorted: no column shows it. */
type RuleSortKey = 'created' | 'name' | 'category' | 'status';

/** The orders of the rules (#1879). By status: those that run, then the paused, then the ones off. */
export const RULE_SORT: TableSortRules<RuleSortKey> = {
	first: { created: 'desc', name: 'asc', category: 'asc', status: 'asc' },
	rest: { key: 'created', dir: 'desc' }
};
export type RuleSort = TableSort<RuleSortKey>;
