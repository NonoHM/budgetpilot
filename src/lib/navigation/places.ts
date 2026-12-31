import { ADMIN_SETTINGS_CATEGORIES } from '$lib/domain/adminSettings';
import * as m from '$lib/paraglide/messages';
import { ADMIN_SETTINGS_LABELS } from './adminSettings';

/** A screen by its name, and the address that opens it. */
export interface Place {
	label: () => string;
	href: string;
}

const TRANSACTIONS: Place = { label: m.nav_transactions, href: '/transactions' };
const NET_WORTH: Place = { label: m.nav_net_worth, href: '/net-worth' };
const IMPORTS: Place = { label: m.nav_imports, href: '/imports' };
const SETTINGS: Place = { label: m.account_menu_settings, href: '/settings' };
const SETTINGS_DATA: Place = { label: m.settings_view_data, href: '/settings?view=data' };
const SETTINGS_ACCOUNT: Place = { label: m.settings_view_account, href: '/settings?view=account' };
const ADMIN: Place = { label: m.account_menu_admin, href: '/admin' };

/** Where each page below a main screen sits, from the main screen down to its parent. */
export const TRAILS = {
	'/transactions/transfers': [TRANSACTIONS],
	'/import': [IMPORTS],
	'/imports/bank-connections': [IMPORTS],
	'/net-worth/[accountId]': [NET_WORTH],
	'/settings/alerts': [SETTINGS],
	'/settings/exchange-rates': [SETTINGS],
	'/settings/exchange-rates/typed': [
		SETTINGS,
		{ label: m.rates_heading, href: '/settings/exchange-rates' }
	],
	'/settings/sessions': [SETTINGS, SETTINGS_ACCOUNT],
	'/settings/security-activity': [SETTINGS, SETTINGS_ACCOUNT],
	'/settings/api': [SETTINGS, SETTINGS_ACCOUNT],
	'/settings/api/deletions': [
		SETTINGS,
		SETTINGS_ACCOUNT,
		{ label: m.api_title, href: '/settings/api' }
	],
	'/settings/pdf': [SETTINGS, SETTINGS_DATA],
	'/settings/accounts/[accountId]': [
		SETTINGS,
		SETTINGS_DATA,
		{ label: m.accounts_settings_heading, href: '/settings/accounts' }
	],
	'/settings/tags': [SETTINGS, SETTINGS_DATA],
	'/settings/accounts': [SETTINGS, SETTINGS_DATA],
	'/settings/remembered-columns': [SETTINGS, SETTINGS_DATA],
	'/settings/remembered-accounts': [SETTINGS, SETTINGS_DATA],
	// Drawn on a phone only: from `lg` the list beside the settings says where the page sits.
	'/admin/settings/[category]': [{ label: m.admin_view_settings, href: '/admin/settings' }],
	'/admin/pdf': [ADMIN, { label: m.admin_view_settings, href: '/admin/settings/receipts' }]
} as const satisfies Record<string, readonly [Place, ...Place[]]>;

export type TrailPage = keyof typeof TRAILS;

/** The screens a page can lead back to. A `Map`, so `/constructor` cannot reach the prototype. */
const NAMES = new Map<string, () => string>([
	['/', m.nav_dashboard],
	['/transactions', m.nav_transactions],
	['/transactions/transfers', m.transfers_title],
	['/budgets', m.nav_budgets],
	['/upcoming-bills', m.nav_upcoming_bills],
	['/reports', m.nav_reports],
	['/net-worth', m.nav_net_worth],
	['/categories', m.nav_categories],
	['/rules', m.nav_rules],
	['/imports', m.nav_imports],
	['/receipts', m.nav_receipts],
	['/alerts', m.nav_alerts],
	['/settings', m.account_menu_settings],
	['/admin', m.account_menu_admin],
	['/import', m.import_heading],
	['/imports/bank-connections', m.bank_connections_heading],
	['/settings/alerts', m.nav_alerts],
	['/settings/exchange-rates', m.rates_heading],
	['/settings/exchange-rates/typed', m.rates_typed_title],
	['/settings/sessions', m.settings_sessions_heading],
	['/settings/security-activity', m.settings_activity_heading],
	['/settings/api', m.api_title],
	['/settings/api/deletions', m.api_deletions_title],
	['/settings/pdf', m.pdf_style_title],
	['/settings/tags', m.tags_settings_heading],
	['/settings/accounts', m.accounts_settings_heading],
	['/settings/remembered-columns', m.settings_mappings_heading],
	['/settings/remembered-accounts', m.settings_remembered_accounts_heading],
	['/admin/invitations', m.admin_invitations_heading],
	['/admin/settings', m.admin_view_settings],
	['/admin/pdf', m.pdf_style_title],
	...ADMIN_SETTINGS_CATEGORIES.map(
		(id) => [`/admin/settings/${id}`, ADMIN_SETTINGS_LABELS[id].label] as const
	)
]);
const NAMES_BY_SHAPE: [RegExp, () => string][] = [
	[/^\/net-worth\/[^/]+$/, m.nav_net_worth],
	[/^\/settings\/accounts\/[^/]+$/, m.statement_check]
];
const STEPS = /^\/(import|imports\/[^/]+)\/columns$/;

/** The name of a screen, `'step'` for a step of a longer task, `null` for anything else. */
export function nameOf(pathname: string): (() => string) | 'step' | null {
	if (STEPS.test(pathname)) return 'step';
	return NAMES.get(pathname) ?? NAMES_BY_SHAPE.find(([shape]) => shape.test(pathname))?.[1] ?? null;
}
