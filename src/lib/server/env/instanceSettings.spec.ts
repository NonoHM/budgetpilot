import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INSTANCE_SETTINGS, INSTANCE_SETTING_NAMES } from '$lib/domain/instanceSettings';
import { denominationOf } from '$lib/domain/currencies';
import { browserAlertsOn } from '$lib/server/alerts/webPush';
import { alertChannels } from '$lib/server/alerts/channels';
import { alertMailServer } from '$lib/server/alerts/mail';
import { tokenLife } from '$lib/server/auth/accessTokenPolicy';
import { resetMail } from '$lib/server/auth/passwordReset';
import { resolveImportMaxAttempts } from '$lib/server/auth/rateLimit';
import { getRegistrationMode } from '$lib/server/auth/registration';
import { securityMailServer } from '$lib/server/auth/securityNotice';
import { backupMaxBytes } from '$lib/server/backup/parseBounds';
import { resolveCsvMaxColumns } from '$lib/server/import/columnBounds';
import { resolveImportMaxRows } from '$lib/server/import/resourceBounds';
import { resolveColumnMappingsPerUser } from '$lib/server/import/mapping/store';
import { newMemberCurrency } from '$lib/server/money/newMemberCurrency';
import { activeSources } from '$lib/server/prices/sources';
import { memberQuotaBytes, receiptMaxBytes } from '$lib/server/receipts/quota';
import { holdStoredSettings, isFixedInEnv } from './instanceSettings';
import { readChoiceSetting, readIntegerSetting } from './readSetting';
import { SETTINGS } from './settings';

vi.mock('$lib/server/db', () => ({ prisma: {} }));
// `getRegistrationMode` reads this module, which SvelteKit fills from process.env at the start.
vi.mock('$env/dynamic/private', () => ({ env: process.env }));

const MEGABYTE = 1_000_000;

/** How the app reads each setting: the real reader, so a setting that bypasses the seam is red. */
const READERS: Record<keyof typeof INSTANCE_SETTINGS, () => string | number> = {
	REGISTRATION_MODE: getRegistrationMode,
	BP_DEFAULT_CURRENCY: newMemberCurrency,
	INVITATION_TTL_HOURS: () => readIntegerSetting('INVITATION_TTL_HOURS'),
	BP_TEMPORARY_PASSWORD_HOURS: () => readIntegerSetting('BP_TEMPORARY_PASSWORD_HOURS'),
	BP_PASSWORD_RESET_MAIL: () => (resetMail() ? 'on' : 'off'),
	BP_SECURITY_MAIL: () => (securityMailServer() ? 'on' : 'off'),
	BP_PASSWORD_MIN_LENGTH: () => readIntegerSetting('BP_PASSWORD_MIN_LENGTH'),
	SESSION_TTL_DAYS: () => readIntegerSetting('SESSION_TTL_DAYS'),
	BP_SESSION_IDLE_TIMEOUT_HOURS: () => readIntegerSetting('BP_SESSION_IDLE_TIMEOUT_HOURS'),
	BP_ACCESS_CONFIRMATION_MINUTES: () => readIntegerSetting('BP_ACCESS_CONFIRMATION_MINUTES'),
	BP_SECURITY_EVENTS_RETENTION_DAYS: () => readIntegerSetting('BP_SECURITY_EVENTS_RETENTION_DAYS'),
	BP_EXCHANGE_RATES: () => readChoiceSetting('BP_EXCHANGE_RATES'),
	BP_SECURITY_PRICES: () => activeSources()[0] ?? 'off',
	BP_CRYPTO_PRICES: () => activeSources()[0] ?? 'off',
	BP_ALERT_BROWSER: () => (browserAlertsOn() ? 'on' : 'off'),
	BP_ALERT_MAIL: () => (alertMailServer() ? 'on' : 'off'),
	BP_ALERT_NTFY: () => (alertChannels().includes('ntfy') ? 'on' : 'off'),
	BP_ALERT_GOTIFY: () => (alertChannels().includes('gotify') ? 'on' : 'off'),
	BP_ALERT_APPRISE: () => (alertChannels().includes('apprise') ? 'on' : 'off'),
	BP_REQUIRE_TWO_FACTOR: () => readChoiceSetting('BP_REQUIRE_TWO_FACTOR'),
	BP_API: () => readChoiceSetting('BP_API'),
	BP_API_ASSISTANT: () => readChoiceSetting('BP_API_ASSISTANT'),
	BP_API_TOKEN_MAX_DAYS: () => tokenLife().max,
	BP_API_TOKEN_MIN_DAYS: () => tokenLife().min,
	BP_API_TOKENS_PER_MEMBER: () => readIntegerSetting('BP_API_TOKENS_PER_MEMBER'),
	BP_RECEIPT_MAX_MB: () => receiptMaxBytes() / MEGABYTE,
	BP_RECEIPTS_MEMBER_QUOTA_MB: () => memberQuotaBytes() / MEGABYTE,
	IMPORT_RATE_LIMIT_MAX_ATTEMPTS: resolveImportMaxAttempts,
	BP_EXPORTS_PER_15_MINUTES: () => readIntegerSetting('BP_EXPORTS_PER_15_MINUTES'),
	BP_IMPORT_MAX_ROWS: resolveImportMaxRows,
	CSV_MAX_COLUMNS: resolveCsvMaxColumns,
	BP_BACKUP_MAX_MB: () => backupMaxBytes() / MEGABYTE,
	COLUMN_MAPPINGS_PER_USER: resolveColumnMappingsPerUser,
	BP_TRANSFER_PAIR_WINDOW_DAYS: () => readIntegerSetting('BP_TRANSFER_PAIR_WINDOW_DAYS'),
	BP_API_RATE_LIMIT_PER_MINUTE: () => readIntegerSetting('BP_API_RATE_LIMIT_PER_MINUTE'),
	BP_API_CONCURRENT_REQUESTS: () => readIntegerSetting('BP_API_CONCURRENT_REQUESTS'),
	BP_API_WRITES_PER_DAY: () => readIntegerSetting('BP_API_WRITES_PER_DAY'),
	BP_API_DELETIONS_PER_DAY: () => readIntegerSetting('BP_API_DELETIONS_PER_DAY'),
	BP_API_DELETE_DELAY_DAYS: () => readIntegerSetting('BP_API_DELETE_DELAY_DAYS')
};
/** A value offered that is not the default, so a reader that ignores the store is told apart. */
const other = (name: keyof typeof INSTANCE_SETTINGS) =>
	INSTANCE_SETTINGS[name].find((value) => value !== String(SETTINGS[name].default))!;

// Mail leaves only with a server to send through, and a reset link is built on the app's address.
beforeEach(() => {
	vi.stubEnv('ORIGIN', 'https://budget.example.com');
	vi.stubEnv('BP_SMTP_HOST', 'smtp.example.com');
	vi.stubEnv('BP_SMTP_FROM', 'budget@example.com');
});

afterEach(() => {
	holdStoredSettings([]);
	vi.unstubAllEnvs();
});

describe.each(INSTANCE_SETTING_NAMES)('%s', (name) => {
	it('offers the default and only values the registry accepts', () => {
		const setting = SETTINGS[name];
		const offered: readonly string[] = INSTANCE_SETTINGS[name];
		expect(offered).toContain(String(setting.default));
		for (const value of offered) {
			if (setting.kind === 'choice') expect(setting.values).toContain(value);
			else if (setting.kind === 'text') expect(denominationOf(value)).not.toBeNull();
			else {
				expect(Number(value)).toBeGreaterThanOrEqual(setting.min);
				expect(Number(value)).toBeLessThanOrEqual(setting.max);
			}
		}
	});

	it('takes the stored value when .env is silent, or holds the default the template ships', () => {
		holdStoredSettings([{ name, value: other(name) }]);
		const template = name === 'BP_REQUIRE_TWO_FACTOR' ? [] : [String(SETTINGS[name].default)];
		for (const written of [undefined, '', ...template]) {
			vi.stubEnv(name, written);
			expect(String(READERS[name]())).toBe(other(name));
			expect(isFixedInEnv(name)).toBe(false);
		}
	});

	it('takes .env when it says something else, whatever is stored', () => {
		vi.stubEnv(name, other(name));
		holdStoredSettings([{ name, value: String(SETTINGS[name].default) }]);
		expect(String(READERS[name]())).toBe(other(name));
		expect(isFixedInEnv(name)).toBe(true);
	});

	it('ignores what is stored under BP_ADMIN_SETTINGS=off, and is fixed', () => {
		vi.stubEnv(name, undefined);
		vi.stubEnv('BP_ADMIN_SETTINGS', 'off');
		holdStoredSettings([{ name, value: other(name) }]);
		expect(String(READERS[name]())).toBe(String(SETTINGS[name].default));
		expect(isFixedInEnv(name)).toBe(true);
	});
});

// Room for the largest backup allowed: unset, a request is cut at 512K.
process.env.BODY_SIZE_LIMIT = '41000000';

describe('stored rows', () => {
	it('drops a value the screen no longer offers and a name it does not know, and says which', () => {
		vi.stubEnv('SESSION_TTL_DAYS', undefined);
		const dropped = holdStoredSettings([
			{ name: 'SESSION_TTL_DAYS', value: '36500' },
			{ name: 'PUBLIC_INSTANCE', value: 'false' },
			{ name: 'constructor', value: 'x' },
			{ name: 'BP_PASSWORD_MIN_LENGTH', value: '15' }
		]);
		expect(dropped).toEqual(['SESSION_TTL_DAYS', 'PUBLIC_INSTANCE', 'constructor']);
		expect(readIntegerSetting('SESSION_TTL_DAYS')).toBe(30);
		expect(readIntegerSetting('BP_PASSWORD_MIN_LENGTH')).toBe(15);
	});

	it('still refuses an unreadable .env value rather than covering it with the stored one', () => {
		vi.stubEnv('SESSION_TTL_DAYS', '0x10');
		holdStoredSettings([{ name: 'SESSION_TTL_DAYS', value: '7' }]);
		expect(() => readIntegerSetting('SESSION_TTL_DAYS')).toThrow('SESSION_TTL_DAYS');
	});
});

// The way out when nobody can enrol, a server clock that drifted for one: the operator writes `off`.
it('takes a written off over a stored two-factor requirement', () => {
	holdStoredSettings([{ name: 'BP_REQUIRE_TWO_FACTOR', value: 'everyone' }]);
	vi.stubEnv('BP_REQUIRE_TWO_FACTOR', 'off');
	expect(readChoiceSetting('BP_REQUIRE_TWO_FACTOR')).toBe('off');
	expect(isFixedInEnv('BP_REQUIRE_TWO_FACTOR')).toBe(true);
});

it('keeps the shortest life of a token under the longest, when .env and the page cross', () => {
	vi.stubEnv('BP_API_TOKEN_MAX_DAYS', '7');
	holdStoredSettings([{ name: 'BP_API_TOKEN_MIN_DAYS', value: '30' }]);
	expect(tokenLife()).toEqual({ min: 7, max: 7 });
});
