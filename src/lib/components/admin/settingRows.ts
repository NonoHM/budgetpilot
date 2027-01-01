import { ADMIN_SETTINGS, type AdminSettingsCategory } from '$lib/domain/adminSettings';
import type { InstanceSettingName } from '$lib/domain/instanceSettings';
import { isPriceSource, PRICE_SOURCE_NAMES } from '$lib/domain/priceSources';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import type { PanelSetting } from '$lib/server/instance/settings';

type Unit = 'day' | 'hour' | 'minute';
export const quantity = (value: string, unit: Unit) =>
	new Intl.NumberFormat(getLocale(), { style: 'unit', unit, unitDisplay: 'long' }).format(
		Number(value)
	);
export const count = (value: string) => new Intl.NumberFormat(getLocale()).format(Number(value));
const days = (value: string) => quantity(value, 'day');
const size = (value: string) =>
	new Intl.NumberFormat(getLocale(), { style: 'unit', unit: 'megabyte' }).format(Number(value));
const onOff = (value: string) =>
	value === 'off' ? m.admin_settings_disabled() : m.admin_settings_enabled();
const access = (value: string) =>
	value === 'read_only' ? m.admin_settings_api_read_only() : onOff(value);
/** Whole days read as days: « 7 days » rather than « 168 hours ». */
const hours = (value: string) =>
	Number(value) % 24 === 0 ? days(String(Number(value) / 24)) : quantity(value, 'hour');

export interface SettingRowText {
	label: () => string;
	info?: () => string;
	show: (value: string) => string;
	/** Drawn as a switch: the value that is on, then the one that is off. */
	toggle?: [on: string, off: string];
	/** What a way out for alerts lacks when it has no server, unless it is a push service. */
	noServer?: { says: () => string; info: () => string };
	/** Searched for in the list of currencies, too long for a plain list. */
	currency?: true;
}

/** How each setting is named and its values written, wherever it is drawn. */
export const SETTING_ROWS: Record<InstanceSettingName, SettingRowText> = {
	REGISTRATION_MODE: {
		label: m.admin_settings_registration,
		info: m.admin_settings_registration_info,
		show: (value) =>
			value === 'open'
				? m.admin_settings_registration_open()
				: m.admin_settings_registration_invited()
	},
	INVITATION_TTL_HOURS: {
		label: m.admin_settings_invitation,
		show: hours
	},
	BP_DEFAULT_CURRENCY: {
		label: m.admin_settings_currency,
		info: m.admin_settings_currency_info,
		show: (value) => value,
		currency: true
	},
	BP_PASSWORD_MIN_LENGTH: {
		label: m.admin_settings_password,
		show: (value) => m.admin_settings_characters({ count: value })
	},
	BP_REQUIRE_TWO_FACTOR: {
		label: m.admin_settings_two_factor,
		info: m.admin_settings_two_factor_info,
		show: (value) =>
			value === 'everyone'
				? m.admin_settings_two_factor_everyone()
				: value === 'admins'
					? m.admin_settings_two_factor_admins()
					: m.admin_settings_two_factor_off()
	},
	SESSION_TTL_DAYS: { label: m.admin_settings_session, show: days },
	BP_SESSION_IDLE_TIMEOUT_HOURS: {
		label: m.admin_settings_idle,
		info: m.admin_settings_idle_info,
		show: hours
	},
	BP_ACCESS_CONFIRMATION_MINUTES: {
		label: m.admin_settings_confirmation,
		info: m.admin_settings_confirmation_info,
		show: (value) => quantity(value, 'minute')
	},
	BP_TEMPORARY_PASSWORD_HOURS: {
		label: m.admin_settings_temporary_password,
		info: m.admin_settings_temporary_password_info,
		show: hours
	},
	BP_PASSWORD_RESET_MAIL: {
		label: m.admin_settings_reset_mail,
		info: m.admin_settings_reset_mail_info,
		show: onOff,
		toggle: ['on', 'off'],
		noServer: { says: m.admin_mail_off, info: m.admin_settings_reset_mail_off_info }
	},
	BP_SECURITY_MAIL: {
		label: m.admin_settings_security_mail,
		info: m.admin_settings_security_mail_info,
		show: onOff,
		toggle: ['on', 'off'],
		noServer: { says: m.admin_mail_off, info: m.admin_mail_off_info }
	},
	BP_SECURITY_EVENTS_RETENTION_DAYS: {
		label: m.admin_settings_activity,
		show: days
	},
	BP_EXCHANGE_RATES: {
		label: m.admin_settings_rates,
		info: m.admin_settings_rates_info,
		show: onOff,
		toggle: ['ecb', 'off']
	},
	BP_SECURITY_PRICES: {
		label: m.admin_settings_prices,
		info: m.admin_settings_prices_info,
		show: (value) =>
			isPriceSource(value) ? PRICE_SOURCE_NAMES[value] : m.admin_settings_disabled()
	},
	BP_CRYPTO_PRICES: {
		label: m.admin_settings_crypto,
		info: m.admin_settings_crypto_info,
		show: onOff,
		toggle: ['coingecko', 'off']
	},
	BP_ALERT_BROWSER: {
		label: m.admin_settings_browser,
		info: m.admin_settings_browser_info,
		show: onOff,
		toggle: ['on', 'off']
	},
	BP_ALERT_MAIL: {
		label: m.admin_mail_title,
		info: m.admin_settings_mail_info,
		show: onOff,
		toggle: ['on', 'off'],
		noServer: { says: m.admin_mail_off, info: m.admin_mail_off_info }
	},
	BP_ALERT_NTFY: {
		label: () => 'ntfy',
		info: m.admin_settings_ntfy_info,
		show: onOff,
		toggle: ['on', 'off']
	},
	BP_ALERT_GOTIFY: {
		label: () => 'Gotify',
		info: m.admin_settings_gotify_info,
		show: onOff,
		toggle: ['on', 'off']
	},
	BP_ALERT_APPRISE: {
		label: () => 'Apprise',
		info: m.admin_settings_apprise_info,
		show: onOff,
		toggle: ['on', 'off']
	},
	BP_API: {
		label: m.admin_settings_api,
		info: m.api_info,
		show: access
	},
	BP_API_ASSISTANT: {
		label: m.admin_settings_assistant,
		info: m.admin_settings_assistant_info,
		show: access
	},
	BP_API_TOKEN_MAX_DAYS: { label: m.admin_settings_token_max, show: days },
	BP_API_TOKEN_MIN_DAYS: { label: m.admin_settings_token_min, show: days },
	BP_API_TOKENS_PER_MEMBER: { label: m.admin_settings_tokens, show: count },
	BP_RECEIPT_MAX_MB: { label: m.admin_settings_receipt_size, show: size },
	BP_RECEIPTS_MEMBER_QUOTA_MB: {
		label: m.admin_settings_receipt_room,
		info: m.admin_settings_receipt_room_info,
		show: size
	},
	IMPORT_RATE_LIMIT_MAX_ATTEMPTS: { label: m.admin_settings_uploads, show: count },
	BP_EXPORTS_PER_15_MINUTES: { label: m.admin_settings_exports, show: count },
	BP_IMPORT_MAX_ROWS: {
		label: m.admin_settings_rows,
		info: m.admin_settings_rows_info,
		show: count
	},
	CSV_MAX_COLUMNS: { label: m.admin_settings_columns, show: count },
	BP_BACKUP_MAX_MB: {
		label: m.admin_settings_backup,
		info: m.admin_settings_backup_info,
		show: size
	},
	COLUMN_MAPPINGS_PER_USER: { label: m.admin_settings_mappings, show: count },
	BP_TRANSFER_PAIR_WINDOW_DAYS: {
		label: m.admin_settings_transfer,
		info: m.admin_settings_transfer_info,
		show: days
	},
	BP_API_RATE_LIMIT_PER_MINUTE: { label: m.admin_settings_api_rate, show: count },
	BP_API_CONCURRENT_REQUESTS: { label: m.admin_settings_api_concurrent, show: count },
	BP_API_WRITES_PER_DAY: {
		label: m.admin_settings_api_writes,
		info: m.admin_settings_api_writes_info,
		show: count
	},
	BP_API_DELETIONS_PER_DAY: {
		label: m.admin_settings_api_deletions,
		info: m.admin_settings_api_writes_info,
		show: count
	},
	BP_API_DELETE_DELAY_DAYS: {
		label: m.admin_settings_api_delay,
		info: m.admin_settings_api_delay_info,
		show: days
	}
};

/** What is in force in a category, under its name in the list: the one or two values that sum it up. */
export function inForce(
	category: Exclude<AdminSettingsCategory, 'ai'>,
	rows: Record<InstanceSettingName, PanelSetting>
): string {
	const shown = (name: InstanceSettingName) => SETTING_ROWS[name].show(rows[name].value);
	switch (category) {
		case 'sign-up':
			return `${shown('REGISTRATION_MODE')}, ${rows.BP_DEFAULT_CURRENCY.value}`;
		case 'sign-in':
			return m.admin_settings_sum_session({ duration: shown('SESSION_TTL_DAYS') });
		case 'alerts': {
			const open = ADMIN_SETTINGS.alerts.filter(
				(name) => rows[name].value !== 'off' && !rows[name].noServer
			);
			return open.length > 0
				? open.map((name) => SETTING_ROWS[name].label()).join(', ')
				: m.admin_settings_disabled();
		}
		case 'api':
			return rows.BP_API.value === 'off'
				? shown('BP_API')
				: `${shown('BP_API')}, ${m.admin_settings_sum_tokens({ duration: shown('BP_API_TOKEN_MAX_DAYS') })}`;
		case 'imports':
			return m.admin_settings_sum_rows({ count: shown('BP_IMPORT_MAX_ROWS') });
		case 'receipts':
			return m.admin_settings_sum_room({ size: shown('BP_RECEIPTS_MEMBER_QUOTA_MB') });
		case 'exchange-rates':
			return shown('BP_EXCHANGE_RATES');
	}
}
