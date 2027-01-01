import type { InstanceSettingName } from './instanceSettings';

/**
 * The pages of Admin > Settings (#1878), in the order of their list, and the settings each one
 * draws. A setting's own address is its page, then `#setting-<NAME>`.
 */
export const ADMIN_SETTINGS = {
	'sign-up': [
		'REGISTRATION_MODE',
		'INVITATION_TTL_HOURS',
		'BP_DEFAULT_CURRENCY',
		'BP_PASSWORD_MIN_LENGTH'
	],
	'sign-in': [
		'BP_REQUIRE_TWO_FACTOR',
		'SESSION_TTL_DAYS',
		'BP_SESSION_IDLE_TIMEOUT_HOURS',
		'BP_ACCESS_CONFIRMATION_MINUTES',
		'BP_PASSWORD_RESET_MAIL',
		'BP_SECURITY_MAIL',
		'BP_TEMPORARY_PASSWORD_HOURS',
		'BP_SECURITY_EVENTS_RETENTION_DAYS'
	],
	alerts: [
		'BP_ALERT_BROWSER',
		'BP_ALERT_MAIL',
		'BP_ALERT_NTFY',
		'BP_ALERT_GOTIFY',
		'BP_ALERT_APPRISE'
	],
	api: [
		'BP_API',
		'BP_API_ASSISTANT',
		'BP_API_TOKEN_MAX_DAYS',
		'BP_API_TOKEN_MIN_DAYS',
		'BP_API_TOKENS_PER_MEMBER',
		'BP_API_WRITES_PER_DAY',
		'BP_API_DELETIONS_PER_DAY',
		'BP_API_DELETE_DELAY_DAYS',
		'BP_API_RATE_LIMIT_PER_MINUTE',
		'BP_API_CONCURRENT_REQUESTS'
	],
	imports: [
		'BP_IMPORT_MAX_ROWS',
		'CSV_MAX_COLUMNS',
		'IMPORT_RATE_LIMIT_MAX_ATTEMPTS',
		'COLUMN_MAPPINGS_PER_USER',
		'BP_BACKUP_MAX_MB',
		'BP_TRANSFER_PAIR_WINDOW_DAYS'
	],
	receipts: ['BP_RECEIPT_MAX_MB', 'BP_RECEIPTS_MEMBER_QUOTA_MB', 'BP_EXPORTS_PER_15_MINUTES'],
	'exchange-rates': ['BP_EXCHANGE_RATES', 'BP_SECURITY_PRICES', 'BP_CRYPTO_PRICES'],
	ai: []
} as const satisfies Record<string, readonly InstanceSettingName[]>;

export type AdminSettingsCategory = keyof typeof ADMIN_SETTINGS;

export const ADMIN_SETTINGS_CATEGORIES = Object.keys(ADMIN_SETTINGS) as AdminSettingsCategory[];

/** Rarely changed: folded under « Limits » at the end of their page. */
export const FOLDED_SETTINGS: readonly InstanceSettingName[] = [
	'BP_API_WRITES_PER_DAY',
	'BP_API_DELETIONS_PER_DAY',
	'BP_API_DELETE_DELAY_DAYS',
	'BP_API_RATE_LIMIT_PER_MINUTE',
	'BP_API_CONCURRENT_REQUESTS'
];

export function isAdminSettingsCategory(value: string): value is AdminSettingsCategory {
	return Object.hasOwn(ADMIN_SETTINGS, value);
}
