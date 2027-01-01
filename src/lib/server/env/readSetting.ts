import { z } from 'zod';
import { OperatorFacingError } from '$lib/server/operatorFacingError';
import { inForce } from './instanceSettings';
import { readOperatorBound, reportBoundDeparture } from './operatorBound';
import { SETTINGS, type IntegerSettingName, type SettingName } from './settings';

/**
 * THE ONE READING OF A WHOLE-NUMBER SETTING, with its range taken from the registry (R14, #754).
 *
 * Two steps, each with one owner. `readOperatorBound` decides the SPELLING (digits 0 to 9 only,
 * blank means unset, never `0x10` or `1e3`), and stays the single place that rule lives. This
 * decides the RANGE: below `min` or above `max` is refused at boot, never clamped and never replaced
 * by the default, so the value in force is always the value the operator wrote (AGENTS.md, « Code
 * style »).
 *
 * The refusal names the variable, the value written, the accepted range, why the ceiling sits
 * where it does, the default, and the two ways out. Never a secret: no integer setting is one.
 */
export function readIntegerSetting(
	name: IntegerSettingName,
	source: NodeJS.ProcessEnv = process.env
): number {
	const setting = SETTINGS[name];
	const value = readOperatorBound(
		{ name, fallback: setting.default, purpose: setting.summary },
		source
	);
	const range = z.number().int().min(setting.min).max(setting.max);
	if (range.safeParse(value).success) return value;

	const side =
		value > setting.max
			? `above the ceiling of ${setting.max}. ${setting.ceiling}`
			: `below the minimum of ${setting.min}.`;
	throw new OperatorFacingError(
		`${name}=${value} is ${side} Accepted: ${setting.min} to ${setting.max} ${setting.unit}. ` +
			`The default is ${setting.default}: remove the line to use it, or write a value in that range. ` +
			'The value is refused rather than adjusted, so the setting in force is always the one you wrote.'
	);
}

/** Every choice whose unknown values are refused rather than read as the default. */
type RefusedChoiceName = {
	[K in SettingName]: (typeof SETTINGS)[K] extends { kind: 'choice'; otherwise: 'refused' }
		? K
		: never;
}[SettingName];

/**
 * THE ONE READING OF A CHOICE whose registry entry says an unknown value is `refused`. Blank and
 * unset are the default; surrounding whitespace is trimmed; the comparison is exact, so `On` is
 * refused rather than guessed. The message lists the accepted values and the default.
 */
export function readChoiceSetting(
	name: RefusedChoiceName,
	source: NodeJS.ProcessEnv = process.env
): string {
	const setting = SETTINGS[name];
	const written = inForce(name, source[name])?.trim();
	if (!written) return setting.default;
	if (z.enum(setting.values).safeParse(written).success) return written;
	throw new OperatorFacingError(
		`${name} must be one of ${setting.values.join(', ')} (got ${JSON.stringify(source[name])}). ${setting.summary} The default is ${setting.default}.`
	);
}

/**
 * A boot check for one whole-number setting: refuse an unreadable or out-of-range value, and warn
 * when the value differs from the default. Not exported, so the naming rule in
 * `assertConfigured.spec.ts` sees only the named checks below, each registered once.
 */
function checkIntegerSetting(name: IntegerSettingName): void {
	const value = readIntegerSetting(name);
	reportBoundDeparture(name, value, SETTINGS[name].default, false);
}

// The six settings #754 found reading `Number()` or `parseInt()` and falling back or clamping. Each
// is registered in `ENVIRONMENT_CHECKS`, which makes the spelling probe in `assertConfigured.spec.ts`
// hold it to the same fourteen spellings as the five older bounds.
export function assertPasswordHashCostConfigured(): void {
	checkIntegerSetting('PASSWORD_HASH_COST');
}
export function assertSessionLifetimeConfigured(): void {
	checkIntegerSetting('SESSION_TTL_DAYS');
}
export function assertSmtpPortConfigured(): void {
	checkIntegerSetting('BP_SMTP_PORT');
}
export function assertInvitationLifetimeConfigured(): void {
	checkIntegerSetting('INVITATION_TTL_HOURS');
}
// Added with the setting itself (#1429), read at each reset.
export function assertTemporaryPasswordLifetimeConfigured(): void {
	checkIntegerSetting('BP_TEMPORARY_PASSWORD_HOURS');
}
export function assertBankSyncLookbackConfigured(): void {
	checkIntegerSetting('BANK_SYNC_FIRST_LOOKBACK_DAYS');
}
export function assertLlmTimeoutConfigured(): void {
	checkIntegerSetting('LLM_TIMEOUT_MS');
}
export function assertLlmConnectTimeoutConfigured(): void {
	checkIntegerSetting('LLM_CONNECT_TIMEOUT_MS');
}
// Added with the settings themselves (#535), so they never had a lenient reading to replace.
export function assertLlmQueueDepthConfigured(): void {
	checkIntegerSetting('BP_LLM_QUEUE_DEPTH');
}
export function assertLlmUserHourlyConfigured(): void {
	checkIntegerSetting('BP_LLM_USER_HOURLY');
}

/** An unknown `BP_ADMIN_SETTINGS` stops the start, so « Off » is never read as « on ». */
export function assertAdminSettingsConfigured(): void {
	readChoiceSetting('BP_ADMIN_SETTINGS');
}

// Added with the setting itself (#221), so it never had a lenient reading to replace.
export function assertSessionIdleTimeoutConfigured(): void {
	checkIntegerSetting('BP_SESSION_IDLE_TIMEOUT_HOURS');
}

// Added with the setting itself, read when a proof opens the window.
export function assertAccessConfirmationConfigured(): void {
	checkIntegerSetting('BP_ACCESS_CONFIRMATION_MINUTES');
}

// Added with the setting itself, read per call by the rate limiter's address key.
export function assertRateLimitIpv6PrefixConfigured(): void {
	checkIntegerSetting('BP_RATE_LIMIT_IPV6_PREFIX');
}

// Added with the setting itself (#1189), read per request by the transfer-pair proposals.
export function assertTransferPairWindowConfigured(): void {
	checkIntegerSetting('BP_TRANSFER_PAIR_WINDOW_DAYS');
}

// Added with the settings themselves (#1523), read per API request or token.
export function assertApiRateLimitConfigured(): void {
	checkIntegerSetting('BP_API_RATE_LIMIT_PER_MINUTE');
}
export function assertApiConcurrentRequestsConfigured(): void {
	checkIntegerSetting('BP_API_CONCURRENT_REQUESTS');
}
export function assertApiWritesPerDayConfigured(): void {
	checkIntegerSetting('BP_API_WRITES_PER_DAY');
}
export function assertApiDeletionsPerDayConfigured(): void {
	checkIntegerSetting('BP_API_DELETIONS_PER_DAY');
}
export function assertApiDeleteDelayConfigured(): void {
	checkIntegerSetting('BP_API_DELETE_DELAY_DAYS');
}
export function assertApiTokenMinDaysConfigured(): void {
	checkIntegerSetting('BP_API_TOKEN_MIN_DAYS');
}
export function assertApiTokenMaxDaysConfigured(): void {
	checkIntegerSetting('BP_API_TOKEN_MAX_DAYS');
}
export function assertApiTokensPerMemberConfigured(): void {
	checkIntegerSetting('BP_API_TOKENS_PER_MEMBER');
}

// Added with the setting itself (#824), read each time a password is chosen.
export function assertPasswordMinLengthConfigured(): void {
	checkIntegerSetting('BP_PASSWORD_MIN_LENGTH');
}

// Added with the setting itself (#1192), read per write and per read of the security activity.
export function assertSecurityEventsRetentionConfigured(): void {
	checkIntegerSetting('BP_SECURITY_EVENTS_RETENTION_DAYS');
}

/** The log seal's interval (#875). `boot.mjs` reads it earlier, by the same rule, for its writer. */
export function assertLogSealIntervalConfigured(): void {
	checkIntegerSetting('BP_LOG_SEAL_INTERVAL');
}

// Added with the setting itself (#1720), read per export.
export function assertExportLimitConfigured(): void {
	checkIntegerSetting('BP_EXPORTS_PER_15_MINUTES');
}

// Added with the settings themselves (#1459), read per upload.
export function assertReceiptSizeConfigured(): void {
	checkIntegerSetting('BP_RECEIPT_MAX_MB');
}
export function assertReceiptQuotaConfigured(): void {
	checkIntegerSetting('BP_RECEIPTS_MEMBER_QUOTA_MB');
}

// Added with the settings themselves (#1738), read per upload.
export function assertImportRowsConfigured(): void {
	checkIntegerSetting('BP_IMPORT_MAX_ROWS');
}
export function assertBackupSizeConfigured(): void {
	checkIntegerSetting('BP_BACKUP_MAX_MB');
}

// Added with the settings themselves (#1752). `boot.mjs` reads the first one earlier, on the safe side.
export function assertUpdateCopyConfigured(): void {
	readChoiceSetting('BP_UPDATE_COPY');
}
export function assertUpdateCopyDaysConfigured(): void {
	checkIntegerSetting('BP_UPDATE_COPY_DAYS');
}
