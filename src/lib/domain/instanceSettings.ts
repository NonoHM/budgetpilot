import { CURRENCY_CODES } from './currencies.ts';

/**
 * The operator settings an administrator may change from /admin (#1737), and the only values the
 * screen offers for each. A closed list on purpose: a value typed freely would need its bounds
 * explained on screen, and `.env` stays there for anything else the registry accepts.
 *
 * What is absent stays in `.env` only: secrets, what decides who is trusted (proxy, cookies), every
 * list of outside hosts, and logging. What the server's memory and time depend on is offered up to a
 * value the server was measured with (#1738), and past it stays in `.env`. A stolen administrator
 * session must not be able to point the app at another host or hide what it did.
 *
 * `BP_SECURITY_EVENTS_RETENTION_DAYS` starts at its default, so the history is never cut short from
 * the web to erase what it shows.
 */
export const INSTANCE_SETTINGS = {
	REGISTRATION_MODE: ['admin_only', 'open'],
	INVITATION_TTL_HOURS: ['24', '72', '168', '720'],
	BP_DEFAULT_CURRENCY: CURRENCY_CODES,
	BP_PASSWORD_MIN_LENGTH: ['12', '15', '20'],
	BP_REQUIRE_TWO_FACTOR: ['off', 'admins', 'everyone'],
	SESSION_TTL_DAYS: ['1', '7', '30', '90'],
	BP_SESSION_IDLE_TIMEOUT_HOURS: ['1', '12', '24', '168', '720'],
	BP_ACCESS_CONFIRMATION_MINUTES: ['5', '15', '30', '60'],
	BP_TEMPORARY_PASSWORD_HOURS: ['1', '24', '72', '168'],
	BP_PASSWORD_RESET_MAIL: ['on', 'off'],
	BP_SECURITY_MAIL: ['on', 'off'],
	BP_SECURITY_EVENTS_RETENTION_DAYS: ['180', '365'],
	BP_EXCHANGE_RATES: ['ecb', 'off'],
	BP_SECURITY_PRICES: ['off', 'yahoo', 'eodhd'],
	BP_CRYPTO_PRICES: ['coingecko', 'off'],
	BP_ALERT_BROWSER: ['on', 'off'],
	BP_ALERT_MAIL: ['on', 'off'],
	BP_ALERT_NTFY: ['on', 'off'],
	BP_ALERT_GOTIFY: ['on', 'off'],
	BP_ALERT_APPRISE: ['on', 'off'],
	BP_API: ['on', 'read_only', 'off'],
	BP_API_ASSISTANT: ['on', 'read_only', 'off'],
	BP_API_TOKEN_MAX_DAYS: ['30', '90', '365', '1095', '3650'],
	BP_API_TOKEN_MIN_DAYS: ['1', '7', '30'],
	BP_API_TOKENS_PER_MEMBER: ['5', '20', '50', '100'],
	BP_RECEIPT_MAX_MB: ['5', '10', '20'],
	BP_RECEIPTS_MEMBER_QUOTA_MB: ['250', '500', '1024', '2000', '3000'],
	IMPORT_RATE_LIMIT_MAX_ATTEMPTS: ['30', '60', '120', '240'],
	BP_EXPORTS_PER_15_MINUTES: ['15', '30', '60', '120'],
	BP_IMPORT_MAX_ROWS: ['1000', '2000', '5000'],
	CSV_MAX_COLUMNS: ['256', '512', '1024', '4096'],
	BP_BACKUP_MAX_MB: ['20', '30', '40'],
	COLUMN_MAPPINGS_PER_USER: ['50', '100', '200', '500'],
	BP_TRANSFER_PAIR_WINDOW_DAYS: ['3', '5', '10', '31'],
	BP_API_RATE_LIMIT_PER_MINUTE: ['30', '60', '120', '600'],
	BP_API_CONCURRENT_REQUESTS: ['1', '3', '5', '10'],
	BP_API_WRITES_PER_DAY: ['50', '200', '1000', '10000'],
	BP_API_DELETIONS_PER_DAY: ['10', '50', '200', '1000'],
	BP_API_DELETE_DELAY_DAYS: ['1', '7', '14', '30']
} as const satisfies Record<string, readonly string[]>;

export type InstanceSettingName = keyof typeof INSTANCE_SETTINGS;

/**
 * The ones that decide who gets in and for how long: changing one asks for full re-authentication,
 * never a recent confirmation (`saveSecuritySetting` in `REAUTH_FACTORS`).
 */
export const SECURITY_SETTINGS: readonly InstanceSettingName[] = [
	'REGISTRATION_MODE',
	'BP_PASSWORD_MIN_LENGTH',
	'BP_REQUIRE_TWO_FACTOR',
	'SESSION_TTL_DAYS',
	'BP_SESSION_IDLE_TIMEOUT_HOURS',
	'BP_ACCESS_CONFIRMATION_MINUTES',
	'BP_TEMPORARY_PASSWORD_HOURS',
	'BP_PASSWORD_RESET_MAIL',
	'BP_SECURITY_MAIL',
	'BP_SECURITY_EVENTS_RETENTION_DAYS',
	'BP_API',
	'BP_API_ASSISTANT',
	'BP_API_TOKEN_MAX_DAYS'
];

export const INSTANCE_SETTING_NAMES = Object.keys(INSTANCE_SETTINGS) as InstanceSettingName[];

export function isInstanceSetting(name: string): name is InstanceSettingName {
	return Object.hasOwn(INSTANCE_SETTINGS, name);
}

/** Whether the screen offers `value` for `name`: the one check a posted or a stored pair passes. */
export function isOffered(name: string, value: string): name is InstanceSettingName {
	return isInstanceSetting(name) && (INSTANCE_SETTINGS[name] as readonly string[]).includes(value);
}
