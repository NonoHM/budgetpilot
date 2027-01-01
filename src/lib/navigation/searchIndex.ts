import type { IconName } from '$lib/components/ui/Icon.svelte';
import { SETTING_ROWS } from '$lib/components/admin/settingRows';
import {
	ADMIN_SETTINGS,
	ADMIN_SETTINGS_CATEGORIES,
	type AdminSettingsCategory
} from '$lib/domain/adminSettings';
import * as m from '$lib/paraglide/messages';
import { ADMIN_SETTINGS_LABELS } from './adminSettings';

/** A screen, or one block of the settings, as the general search finds it. */
export interface SearchEntry {
	/** Kept in the browser's recent list: a renamed key drops out of it, and nothing else. */
	key: string;
	label: () => string;
	href: string;
	icon: IconName;
	/** Where it sits, for a block of the settings. */
	place?: () => string;
	/** Everyday words that also find it, separated by spaces, in the reader's language. */
	words: () => string;
	/** Left out for whoever cannot open it. */
	needs?: 'admin' | 'api' | 'assistant';
}

/** In the menu's own order. */
export const SEARCH_PAGES: readonly SearchEntry[] = [
	{
		key: 'dashboard',
		label: m.nav_dashboard,
		href: '/',
		icon: 'dashboard',
		words: m.search_words_dashboard
	},
	{
		key: 'transactions',
		label: m.nav_transactions,
		href: '/transactions',
		icon: 'transactions',
		words: m.search_words_transactions
	},
	{
		key: 'transfers',
		label: m.transfers_title,
		href: '/transactions/transfers',
		icon: 'transactions',
		place: m.nav_transactions,
		words: m.search_words_transfers
	},
	{
		key: 'budgets',
		label: m.nav_budgets,
		href: '/budgets',
		icon: 'budgets',
		words: m.search_words_budgets
	},
	{
		key: 'upcoming-bills',
		label: m.nav_upcoming_bills,
		href: '/upcoming-bills',
		icon: 'upcoming-bills',
		words: m.search_words_upcoming_bills
	},
	{
		key: 'reports',
		label: m.nav_reports,
		href: '/reports',
		icon: 'reports',
		words: m.search_words_reports
	},
	{
		key: 'net-worth',
		label: m.nav_net_worth,
		href: '/net-worth',
		icon: 'net-worth',
		words: m.search_words_net_worth
	},
	{
		key: 'categories',
		label: m.nav_categories,
		href: '/categories',
		icon: 'categories',
		words: m.search_words_categories
	},
	{ key: 'rules', label: m.nav_rules, href: '/rules', icon: 'rules', words: m.search_words_rules },
	{
		key: 'imports',
		label: m.nav_imports,
		href: '/imports',
		icon: 'imports',
		words: m.search_words_imports
	},
	{
		key: 'import',
		label: m.imports_empty_cta,
		href: '/import',
		icon: 'upload',
		place: m.nav_imports,
		words: m.search_words_import
	},
	{
		key: 'bank-connections',
		label: m.bank_connections_heading,
		href: '/imports/bank-connections',
		icon: 'bank',
		place: m.nav_imports,
		words: m.search_words_bank_connections
	},
	{
		key: 'receipts',
		label: m.nav_receipts,
		href: '/receipts',
		icon: 'receipts',
		words: m.search_words_receipts_page
	},
	{
		key: 'alerts',
		label: m.nav_alerts,
		href: '/alerts',
		icon: 'alerts',
		words: m.search_words_alerts
	},
	{
		key: 'settings',
		label: m.account_menu_settings,
		href: '/settings',
		icon: 'settings',
		words: m.search_words_settings
	}
];

const setting = (
	key: string,
	href: string,
	place: () => string,
	label: () => string,
	words: () => string,
	needs?: SearchEntry['needs']
): SearchEntry => ({ key, href, place, label, words, needs, icon: 'settings' });

const PREFERENCES = m.settings_view_preferences;
const ACCOUNT = m.settings_view_account;
const DATA = m.settings_view_data;
const ADMIN = m.account_menu_admin;

/** What a page of Admin > Settings holds beside the settings it is found by. */
const ADMIN_WORDS: Partial<Record<AdminSettingsCategory, () => string>> = {
	alerts: () => `smtp ${m.admin_mail_server()}`,
	ai: m.search_words_admin_ai
};

export const SEARCH_SETTINGS: readonly SearchEntry[] = [
	setting(
		'language',
		'/settings#language',
		PREFERENCES,
		m.settings_language_label,
		m.search_words_language
	),
	setting(
		'base-currency',
		'/settings#base-currency',
		PREFERENCES,
		m.settings_base_currency_label,
		m.search_words_base_currency
	),
	setting(
		'exchange-rates',
		'/settings/exchange-rates',
		PREFERENCES,
		m.rates_heading,
		m.search_words_rates
	),
	setting(
		'alert-settings',
		'/settings/alerts',
		PREFERENCES,
		m.nav_alerts,
		m.search_words_alert_settings
	),
	setting(
		'assistant',
		'/settings#assistant',
		PREFERENCES,
		m.assistant_title,
		m.search_words_assistant,
		'assistant'
	),
	setting(
		'receipt-photos',
		'/settings#lighter-photos',
		PREFERENCES,
		m.receipts_lighter,
		m.search_words_receipts
	),
	setting(
		'appearance',
		'/settings#appearance',
		PREFERENCES,
		m.settings_appearance_heading,
		m.search_words_appearance
	),
	setting(
		'profile',
		'/settings?view=account#profile',
		ACCOUNT,
		m.profile_title,
		m.search_words_profile
	),
	setting(
		'email',
		'/settings?view=account#email',
		ACCOUNT,
		m.email_change_title,
		m.search_words_email
	),
	setting(
		'password',
		'/settings?view=account#password',
		ACCOUNT,
		m.settings_password_label,
		m.search_words_password
	),
	setting(
		'two-factor',
		'/settings?view=account#two-factor',
		ACCOUNT,
		m.settings_mfa_heading,
		m.search_words_two_factor
	),
	setting(
		'sessions',
		'/settings/sessions',
		ACCOUNT,
		m.settings_sessions_heading,
		m.search_words_sessions
	),
	setting('api', '/settings/api', ACCOUNT, m.api_title, m.search_words_api, 'api'),
	setting(
		'api-deletions',
		'/settings/api/deletions',
		m.api_title,
		m.api_deletions_title,
		m.search_words_api_deletions,
		'api'
	),
	setting(
		'security-activity',
		'/settings/security-activity',
		ACCOUNT,
		m.settings_activity_heading,
		m.search_words_activity
	),
	setting(
		'delete-account',
		'/settings?view=account#delete-account',
		ACCOUNT,
		m.settings_delete_account_title,
		m.search_words_delete_account
	),
	setting(
		'export',
		'/settings?view=data#export',
		DATA,
		m.settings_export_heading,
		m.search_words_export
	),
	setting('pdf-style', '/settings/pdf', DATA, m.pdf_style_title, m.search_words_pdf),
	setting(
		'backup',
		'/settings?view=data#backup',
		DATA,
		m.settings_backup_heading,
		m.search_words_backup
	),
	setting('tags', '/settings/tags', DATA, m.tags_settings_heading, m.search_words_tags),
	setting(
		'accounts',
		'/settings/accounts',
		DATA,
		m.accounts_settings_heading,
		m.search_words_accounts
	),
	setting(
		'remembered-columns',
		'/settings/remembered-columns',
		DATA,
		m.settings_mappings_heading,
		m.search_words_columns
	),
	setting(
		'remembered-accounts',
		'/settings/remembered-accounts',
		DATA,
		m.settings_remembered_accounts_heading,
		m.search_words_remembered_accounts
	),
	setting('members', '/admin', ADMIN, m.admin_view_members, m.search_words_members, 'admin'),
	setting(
		'invitations',
		'/admin/invitations',
		ADMIN,
		m.admin_invitations_heading,
		m.search_words_invitations,
		'admin'
	),
	setting(
		'instance-settings',
		'/admin/settings',
		ADMIN,
		m.admin_view_settings,
		m.search_words_instance,
		'admin'
	),
	...ADMIN_SETTINGS_CATEGORIES.map((id) =>
		setting(
			`admin-${id}`,
			`/admin/settings/${id}`,
			ADMIN,
			ADMIN_SETTINGS_LABELS[id].label,
			() =>
				[
					...ADMIN_SETTINGS[id].map((name) => SETTING_ROWS[name].label()),
					ADMIN_WORDS[id]?.() ?? ''
				].join(' '),
			'admin'
		)
	),
	setting(
		'instance-pdf',
		'/admin/pdf',
		ADMIN,
		m.search_pdf_all_members,
		m.search_words_pdf,
		'admin'
	)
];
