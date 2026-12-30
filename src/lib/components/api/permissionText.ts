import {
	accessLevelsOf,
	API_SCOPES,
	FORCE_DELETION,
	type AccessLevel,
	type ApiFamily,
	type ApiScope,
	type ApiSubject
} from '$lib/domain/accessTokens';
import type { DeletableKind } from '$lib/domain/apiDeletions';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';

/** The words of an access token's permissions, for the form that gives them and the list that shows them. */

export const SUBJECT_LABEL: Record<ApiSubject, () => string> = {
	accounts: m.api_scope_accounts,
	transactions: m.api_scope_transactions,
	'transaction-details': m.api_scope_transaction_details,
	categories: m.api_scope_categories,
	tags: m.api_scope_tags,
	budgets: m.api_scope_budgets,
	'net-worth': m.api_scope_net_worth,
	'net-worth-history': m.api_scope_net_worth_history,
	goals: m.api_scope_goals,
	rules: m.api_scope_rules,
	notes: m.api_scope_notes,
	recurring: m.api_scope_recurring,
	alerts: m.api_scope_alerts,
	'exchange-rates': m.api_scope_exchange_rates,
	reports: m.api_scope_reports,
	imports: m.api_scope_imports,
	'bank-connections': m.api_scope_bank_connections,
	'statement-balances': m.api_scope_statement_balances,
	receipts: m.api_scope_receipts
};

/** What the name of a subject cannot say: what comes with it, or what else it needs. */
export const SUBJECT_INFO: Partial<Record<ApiSubject, () => string>> = {
	transactions: m.api_transactions_info,
	notes: m.api_notes_info,
	categories: m.api_read_with_transactions,
	tags: m.api_read_with_transactions,
	'transaction-details': m.api_transaction_details_info,
	rules: m.api_rules_info,
	accounts: m.api_accounts_info,
	goals: m.api_goals_info,
	alerts: m.api_alerts_info,
	'net-worth-history': m.api_changed_with_net_worth
};

export const FAMILY_LABEL: Record<ApiFamily, () => string> = {
	transactions: m.api_family_transactions,
	accounts: m.api_family_accounts,
	budgets: m.api_family_budgets,
	'net-worth': m.api_family_net_worth
};

const LEVEL_LABEL: Record<AccessLevel, () => string> = {
	none: m.api_scope_none,
	read: m.api_level_read,
	write: m.api_level_write,
	both: m.api_level_both,
	delete: m.api_level_delete
};

/** « Delete » gives everything the subject has, so it says so, and names no reading where there is none. */
export const levelLabel = (subject: ApiSubject, level: AccessLevel): string =>
	level === 'delete' && !accessLevelsOf(subject).includes('read')
		? m.api_level_write_delete()
		: LEVEL_LABEL[level]();

/** What one waiting deletion is, beside its name. */
export const KIND_LABEL: Record<DeletableKind, () => string> = {
	transactions: m.api_kind_transactions,
	receipts: m.api_kind_receipts,
	categories: m.api_kind_categories,
	tags: m.api_kind_tags,
	budgets: m.api_kind_budgets,
	'net-worth': m.api_kind_net_worth,
	goals: m.api_kind_goals,
	rules: m.api_kind_rules,
	recurring: m.api_kind_recurring,
	'exchange-rates': m.api_kind_exchange_rates
};

const subjectOf = (scope: ApiScope) => scope.slice(0, scope.indexOf(':')) as ApiSubject;

/** One line for what is read, one for what is changed, one for what is deleted: « everything » of `offered`, or the names. */
export function permissionLines(
	granted: readonly ApiScope[],
	offered: readonly ApiScope[] = API_SCOPES
): string[] {
	const list = new Intl.ListFormat(getLocale(), { type: 'conjunction' });
	const lines = [
		{ verb: ':read', line: m.api_reads },
		{ verb: ':write', line: m.api_writes },
		{ verb: ':delete', line: m.api_deletes }
	];
	const said = lines.flatMap(({ verb, line }) => {
		const all = offered.filter((scope) => scope.endsWith(verb));
		const held = all.filter((scope) => granted.includes(scope));
		if (held.length === 0) return [];
		const names = held.map((scope) => SUBJECT_LABEL[subjectOf(scope)]().toLocaleLowerCase());
		return [line({ what: held.length === all.length ? m.api_everything() : list.format(names) })];
	});
	return granted.includes(FORCE_DELETION) && offered.includes(FORCE_DELETION)
		? [...said, m.api_deletes_at_once()]
		: said;
}
