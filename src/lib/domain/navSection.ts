/**
 * Which navigation entry a path belongs to, or `null` for a page in no section.
 *
 * `null` rather than a Dashboard fallback (#1272): the fallback highlighted Dashboard on
 * /categories and /admin. Settings and Admin sit in the account menu, so they map to `null`. A `Map`, so a segment such as `constructor` cannot reach the prototype.
 */
export type NavSection =
	| 'dashboard'
	| 'transactions'
	| 'budgets'
	| 'upcoming-bills'
	| 'reports'
	| 'net-worth'
	| 'categories'
	| 'rules'
	| 'imports'
	| 'receipts'
	| 'alerts';

const BY_FIRST_SEGMENT = new Map<string, NavSection>([
	['', 'dashboard'],
	['transactions', 'transactions'],
	['budgets', 'budgets'],
	['upcoming-bills', 'upcoming-bills'],
	['reports', 'reports'],
	['net-worth', 'net-worth'],
	['categories', 'categories'],
	['rules', 'rules'],
	['imports', 'imports'],
	['import', 'imports'],
	['receipts', 'receipts'],
	['alerts', 'alerts']
]);

export function navSectionFor(pathname: string): NavSection | null {
	return BY_FIRST_SEGMENT.get(pathname.split('/')[1] ?? '') ?? null;
}
