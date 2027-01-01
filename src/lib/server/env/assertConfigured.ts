import {
	assertApiAssistantConfigured,
	assertApiConfigured,
	assertApiTokenLifeConfigured
} from '$lib/server/auth/accessTokenPolicy';
import { assertBootstrapTokenConfigured } from '$lib/server/auth/bootstrapToken';
import {
	assertImportRateLimitConfigured,
	assertRateLimitSecretConfigured
} from '$lib/server/auth/rateLimit';
import { assertRequireTwoFactorConfigured } from '$lib/server/auth/twoFactorPolicy';
import { assertBackupBoundConfigured } from '$lib/server/backup/parseBounds';
import { assertEncryptionKeyConfigured } from '$lib/server/crypto';
import { assertDatabaseConfigured } from '$lib/server/database/bootCheck';
import { assertCsvColumnBoundConfigured } from '$lib/server/import/columnBounds';
import { assertColumnMappingCapConfigured } from '$lib/server/import/mapping/store';
import { assertXlsxBoundConfigured } from '$lib/server/import/zipBounds';
import { assertForwardingConfigSafe } from '$lib/server/net/clientAddress';
import { OperatorFacingError } from '$lib/server/operatorFacingError';
import { describeErrorForLog } from '$lib/server/errors';
import { assertLoggingConfigured } from '$lib/server/logging';
import {
	assertAdminSettingsConfigured,
	assertBankSyncLookbackConfigured,
	assertInvitationLifetimeConfigured,
	assertTemporaryPasswordLifetimeConfigured,
	assertSmtpPortConfigured,
	assertLlmConnectTimeoutConfigured,
	assertLlmQueueDepthConfigured,
	assertLlmTimeoutConfigured,
	assertLlmUserHourlyConfigured,
	assertLogSealIntervalConfigured,
	assertPasswordHashCostConfigured,
	assertSessionIdleTimeoutConfigured,
	assertRateLimitIpv6PrefixConfigured,
	assertSessionLifetimeConfigured,
	assertExportLimitConfigured,
	assertTransferPairWindowConfigured,
	assertAccessConfirmationConfigured,
	assertApiConcurrentRequestsConfigured,
	assertApiWritesPerDayConfigured,
	assertApiDeletionsPerDayConfigured,
	assertApiDeleteDelayConfigured,
	assertApiRateLimitConfigured,
	assertApiTokenMaxDaysConfigured,
	assertApiTokenMinDaysConfigured,
	assertApiTokensPerMemberConfigured,
	assertReceiptQuotaConfigured,
	assertBackupSizeConfigured,
	assertImportRowsConfigured,
	assertReceiptSizeConfigured,
	assertPasswordMinLengthConfigured,
	assertSecurityEventsRetentionConfigured,
	assertUpdateCopyConfigured,
	assertUpdateCopyDaysConfigured
} from '$lib/server/env/readSetting';
import { assertSecretFilesSafe } from '$lib/server/env/secretFiles';
import { assertSecretSourcesConfigured } from '$lib/server/env/secretSources';
import {
	assertLlmApiKeyConfigured,
	assertLlmModelDigestConfigured
} from '$lib/server/insights/modelHostConfig';
import { assertNewMemberCurrencyConfigured } from '$lib/server/money/newMemberCurrency';
import { assertExchangeRatesConfigured } from '$lib/server/money/referenceRates';
import {
	assertCryptoPricesConfigured,
	assertSecurityPricesConfigured
} from '$lib/server/prices/sources';
import { assertAlertChannelsConfigured } from '$lib/server/alerts/channels';
import { assertAlertMailConfigured } from '$lib/server/alerts/mail';
import { assertPasswordResetMailConfigured } from '$lib/server/auth/passwordReset';
import { assertSecurityMailConfigured } from '$lib/server/auth/securityNotice';
import { assertMailServerConfigured } from '$lib/server/mail/server';
import { assertAlertPushOriginsConfigured } from '$lib/server/alerts/pushTarget';
import {
	assertAlertBrowserConfigured,
	assertAlertBrowserOriginsConfigured
} from '$lib/server/alerts/webPush';

type Check = [name: string, run: () => void | Promise<void>];

/**
 * Runs every check and returns the messages of the ones that failed, instead of stopping at the
 * first.
 *
 * Kept separate from `assertEnvironmentConfigured` so the collection behaviour can be tested on
 * its own: standing up eleven real configuration failures to assert "it did not stop at the first"
 * would make the spec a test of eleven other modules, and the property under test here is the
 * loop.
 */
export async function collectEnvironmentProblems(checks: Check[]): Promise<string[]> {
	const problems: string[] = [];
	for (const [name, run] of checks) {
		try {
			await run();
		} catch (caught) {
			// Only a message a check wrote for the operator enters the report, because the report is
			// itself an OperatorFacingError and the log prints it whole. A check that reads the
			// database can fail with a message quoting a row (#816).
			problems.push(
				caught instanceof OperatorFacingError
					? caught.message
					: `${name}: ${describeErrorForLog(caught)}`
			);
		}
	}
	return problems;
}

/**
 * The single boot-time configuration gate.
 *
 * **Why it collects rather than fails fast.** An operator installing this for the first time met
 * FOUR consecutive failed boots, each revealing exactly one more variable, because every phase
 * stopped at its first failure and nothing accumulated. Three of the four messages named a
 * variable without naming its format, so setting the variable earned another boot rather than a
 * running app.
 *
 * **And a second reason, independent of ergonomics, which is what makes this a correctness fix.**
 * Two of these checks used to throw from module bodies that hooks.server.ts imported for their
 * side effect alone. Source order there was `rateLimit` then `crypto`; the published image threw
 * TOTP_ENCRYPTION_KEY first. The evaluation order was a property of the production chunk graph,
 * not of the source, so the sequence an operator walks could change on any dependency or build
 * change — and no test would notice, because each individual message is still correct. Collecting
 * removes the ordering question rather than pinning it.
 *
 * Every message below belongs to the module that owns the variable and is reused verbatim rather
 * than restated here: a copy would be a second source, and the two would drift.
 * `assertBootstrapTokenConfigured` is the shape the others were brought up to — what, why, the
 * format, and a command that generates a valid value.
 *
 * Ordering here is presentation only. The list is walked to the end whatever happens, so no
 * failure can hide another, which is precisely the property the module-level throws lacked.
 */
export async function assertEnvironmentConfigured(): Promise<void> {
	const problems = await collectEnvironmentProblems(ENVIRONMENT_CHECKS);
	if (problems.length === 0) return;

	throw new OperatorFacingError(buildEnvironmentReport(problems));
}

/**
 * Every boot check, each registered exactly once.
 *
 * **What counts as a boot check is a naming rule, and a test enforces it both ways.** A boot check
 * is a function exported from a module under `src/lib` and named `assert<Thing>Configured` or
 * `assert<Thing>Safe`. `assertConfigured.spec.ts` enumerates every such export from the tree and
 * fails unless each is registered here exactly once, and unless every entry here is one of them
 * (#738). So a new check cannot be added unregistered and green, and a check named outside the
 * rule cannot be registered without that test saying so.
 *
 * Compared by FUNCTION REFERENCE, never by name: the older bound specs scanned this file's text,
 * which the import line at the top satisfies on its own, so deleting an entry left them green
 * (#715). `init` awaiting `assertEnvironmentConfigured` is asserted by calling `init`, in
 * `src/hooks.server.init.spec.ts`.
 */
export const ENVIRONMENT_CHECKS: Check[] = [
	['DATABASE_URL / DATABASE_PROVIDER', assertDatabaseConfigured],
	['TOTP_ENCRYPTION_KEY', assertEncryptionKeyConfigured],
	['RATE_LIMIT_HASH_SECRET', assertRateLimitSecretConfigured],
	['BOOTSTRAP_TOKEN', assertBootstrapTokenConfigured],
	['ADDRESS_HEADER / XFF_DEPTH', assertForwardingConfigSafe],
	['IMPORT_XLSX_MAX_UNCOMPRESSED_MB', assertXlsxBoundConfigured],
	['BACKUP_MAX_JSON_NODES', assertBackupBoundConfigured],
	['BP_BACKUP_MAX_MB', assertBackupSizeConfigured],
	['BP_IMPORT_MAX_ROWS', assertImportRowsConfigured],
	['CSV_MAX_COLUMNS', assertCsvColumnBoundConfigured],
	['COLUMN_MAPPINGS_PER_USER', assertColumnMappingCapConfigured],
	['IMPORT_RATE_LIMIT_MAX_ATTEMPTS', assertImportRateLimitConfigured],
	['BP_EXPORTS_PER_15_MINUTES', assertExportLimitConfigured],
	['BP_TRANSFER_PAIR_WINDOW_DAYS', assertTransferPairWindowConfigured],
	['BP_RECEIPT_MAX_MB', assertReceiptSizeConfigured],
	['BP_RECEIPTS_MEMBER_QUOTA_MB', assertReceiptQuotaConfigured],
	['BP_LOG_LEVEL / BP_SECURITY_LOG / BP_LOG_SEAL', assertLoggingConfigured],
	['BP_LOG_SEAL_INTERVAL', assertLogSealIntervalConfigured],
	['PASSWORD_HASH_COST', assertPasswordHashCostConfigured],
	['SESSION_TTL_DAYS', assertSessionLifetimeConfigured],
	['BP_SESSION_IDLE_TIMEOUT_HOURS', assertSessionIdleTimeoutConfigured],
	['BP_ACCESS_CONFIRMATION_MINUTES', assertAccessConfirmationConfigured],
	['BP_REQUIRE_TWO_FACTOR', assertRequireTwoFactorConfigured],
	['BP_API', assertApiConfigured],
	['BP_API_ASSISTANT', assertApiAssistantConfigured],
	['BP_API_TOKEN_MIN_DAYS', assertApiTokenMinDaysConfigured],
	['BP_API_TOKEN_MAX_DAYS', assertApiTokenMaxDaysConfigured],
	['BP_API_TOKEN_MIN_DAYS / BP_API_TOKEN_MAX_DAYS', assertApiTokenLifeConfigured],
	['BP_API_TOKENS_PER_MEMBER', assertApiTokensPerMemberConfigured],
	['BP_API_RATE_LIMIT_PER_MINUTE', assertApiRateLimitConfigured],
	['BP_API_CONCURRENT_REQUESTS', assertApiConcurrentRequestsConfigured],
	['BP_API_WRITES_PER_DAY', assertApiWritesPerDayConfigured],
	['BP_API_DELETIONS_PER_DAY', assertApiDeletionsPerDayConfigured],
	['BP_API_DELETE_DELAY_DAYS', assertApiDeleteDelayConfigured],
	['BP_PASSWORD_MIN_LENGTH', assertPasswordMinLengthConfigured],
	['BP_SECURITY_EVENTS_RETENTION_DAYS', assertSecurityEventsRetentionConfigured],
	['BP_UPDATE_COPY', assertUpdateCopyConfigured],
	['BP_UPDATE_COPY_DAYS', assertUpdateCopyDaysConfigured],
	['BP_RATE_LIMIT_IPV6_PREFIX', assertRateLimitIpv6PrefixConfigured],
	['INVITATION_TTL_HOURS', assertInvitationLifetimeConfigured],
	['BP_TEMPORARY_PASSWORD_HOURS', assertTemporaryPasswordLifetimeConfigured],
	['BP_PASSWORD_RESET_MAIL', assertPasswordResetMailConfigured],
	['BP_SECURITY_MAIL', assertSecurityMailConfigured],
	['BANK_SYNC_FIRST_LOOKBACK_DAYS', assertBankSyncLookbackConfigured],
	['LLM_TIMEOUT_MS', assertLlmTimeoutConfigured],
	['LLM_CONNECT_TIMEOUT_MS', assertLlmConnectTimeoutConfigured],
	['BP_LLM_QUEUE_DEPTH', assertLlmQueueDepthConfigured],
	['BP_LLM_USER_HOURLY', assertLlmUserHourlyConfigured],
	['BP_LLM_MODEL_DIGEST', assertLlmModelDigestConfigured],
	['BP_LLM_API_KEY', assertLlmApiKeyConfigured],
	['BP_DEFAULT_CURRENCY', assertNewMemberCurrencyConfigured],
	['BP_ADMIN_SETTINGS', assertAdminSettingsConfigured],
	['BP_EXCHANGE_RATES', assertExchangeRatesConfigured],
	['BP_SECURITY_PRICES', assertSecurityPricesConfigured],
	['BP_CRYPTO_PRICES', assertCryptoPricesConfigured],
	['BP_ALERT_PUSH_ORIGINS', assertAlertPushOriginsConfigured],
	['BP_ALERT_BROWSER', assertAlertBrowserConfigured],
	['BP_ALERT_BROWSER_ORIGINS', assertAlertBrowserOriginsConfigured],
	['BP_ALERT_MAIL', assertAlertMailConfigured],
	['BP_ALERT_NTFY', assertAlertChannelsConfigured],
	['BP_SMTP_PORT', assertSmtpPortConfigured],
	['BP_SMTP_HOST', assertMailServerConfigured],
	['BP_STRICT_SECRET_FILES', assertSecretFilesSafe],
	['<NAME>_FILE', assertSecretSourcesConfigured]
];

/**
 * The report an operator actually reads, separated from the checks so its shape can be asserted
 * without configuring anything.
 *
 * The closing paragraph names WHERE the values go, because every message above names a variable
 * and none of them says which file it belongs in — which is a thing you only know if you already
 * knew it.
 */
export function buildEnvironmentReport(problems: string[]): string {
	const heading =
		problems.length === 1
			? 'BudgetPilot cannot start: one configuration problem.'
			: `BudgetPilot cannot start: ${problems.length} configuration problems, all of them listed below rather than one per restart.`;

	return (
		`${heading}\n\n` +
		problems.map((problem, index) => `  ${index + 1}. ${problem}`).join('\n\n') +
		'\n\nAll of these go in the same place: the .env file next to docker-compose.yml. ' +
		'`npm run setup` writes the three secrets for you. Restart after editing.'
	);
}
