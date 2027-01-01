/**
 * Every name a log line can carry, in one place (#250, comment of 2026-10-01).
 *
 * Three vocabularies, each from the source that owns it, so an upstream rename is a change to this
 * file and nothing else:
 *
 *  - FIELD: the OpenTelemetry Logs Data Model, whose specification reads « Status: Stable », written
 *    as flat snake_case keys (`timestamp`, `severity_number`, `event_name`, `trace_id`, `body`).
 *    https://opentelemetry.io/docs/specs/otel/logs/data-model/
 *  - ATTRIBUTE: the OpenTelemetry semantic conventions marked Stable (`service.name`,
 *    `http.request.method`, `http.route`, `http.response.status_code`, `error.type`), and
 *    `budgetpilot.*` for everything this application defines itself.
 *  - EVENT: the OWASP Logging Vocabulary where it has a name (`sys_startup`, `sys_crash`,
 *    `sys_monitor_disabled`), without the user the vocabulary appends, because an identifier inside a
 *    name that must stay static and low-cardinality is a join key nobody chose. Everything else is
 *    `budgetpilot.<area>.<what>`.
 *
 * A renamed field is a new field: the old name stays readable until it is deprecated, because a
 * collector recipe matches on the name it was written for. `SCHEMA_VERSION` changes when a name
 * here changes meaning.
 *
 * Imported by `boot.mjs` as TypeScript source, so this file uses only erasable syntax and imports
 * nothing.
 */

/** Bumped when any name below changes meaning or is removed. Adding a name does not bump it. */
export const SCHEMA_VERSION = 1;

export const FIELD = {
	timestamp: 'timestamp',
	severityText: 'severity_text',
	severityNumber: 'severity_number',
	eventName: 'event_name',
	body: 'body',
	traceId: 'trace_id'
} as const;

export const ATTRIBUTE = {
	// OpenTelemetry, Stable.
	serviceName: 'service.name',
	serviceVersion: 'service.version',
	httpMethod: 'http.request.method',
	httpRoute: 'http.route',
	httpStatus: 'http.response.status_code',
	errorType: 'error.type',

	// The envelope's own integrity fields.
	logSchema: 'budgetpilot.log.schema',
	logBootId: 'budgetpilot.log.boot_id',
	logSeq: 'budgetpilot.log.seq',
	logPrev: 'budgetpilot.log.prev',

	// Errors, mapped from `loggableError` (server/errors.ts) and nothing else.
	errorCode: 'budgetpilot.error.code',
	errorId: 'budgetpilot.error.id',
	errorOperatorMessage: 'budgetpilot.error.operator_message',
	causeType: 'budgetpilot.error.cause_type',
	causeCode: 'budgetpilot.error.cause_code',
	crashOrigin: 'budgetpilot.crash.origin',
	crashSite: 'budgetpilot.crash.site',

	// Configuration read at boot.
	configPublicInstance: 'budgetpilot.config.public_instance',
	configCookiesSecure: 'budgetpilot.config.cookies_secure',
	configDatabaseProvider: 'budgetpilot.config.database_provider',
	configTrustedProxyRanges: 'budgetpilot.config.trusted_proxy_ranges',
	configOriginSet: 'budgetpilot.config.origin_set',
	configOrigin: 'budgetpilot.config.origin',
	configSecurityLog: 'budgetpilot.config.security_log',
	configLogLevel: 'budgetpilot.config.log_level',
	configLogSeal: 'budgetpilot.config.log_seal',
	configName: 'budgetpilot.config.name',
	configValue: 'budgetpilot.config.value',
	configDefault: 'budgetpilot.config.default',
	configDirection: 'budgetpilot.config.direction',
	configBelowHonestMinimum: 'budgetpilot.config.below_honest_minimum',
	configSettingValue: 'budgetpilot.config.setting_value',
	configSettingPrevious: 'budgetpilot.config.setting_previous',
	configSettingApplied: 'budgetpilot.config.setting_applied',
	configFileMode: 'budgetpilot.config.file_mode',
	configModelHost: 'budgetpilot.config.model_host',
	monitor: 'budgetpilot.monitor',

	// Boot backfills.
	backfillName: 'budgetpilot.backfill.name',
	backfillStage: 'budgetpilot.backfill.stage',
	backfillCount: 'budgetpilot.backfill.count',
	backfillPending: 'budgetpilot.backfill.pending',
	backfillUnkeyed: 'budgetpilot.backfill.unkeyed',
	backfillBatchesFiled: 'budgetpilot.backfill.batches_filed',
	backfillUsers: 'budgetpilot.backfill.users',
	backfillRowsMerged: 'budgetpilot.backfill.rows_merged',
	backfillRepointed: 'budgetpilot.backfill.transactions_repointed',
	backfillWaitedSeconds: 'budgetpilot.backfill.waited_seconds',
	backfillAccountGroups: 'budgetpilot.backfill.account_groups',
	backfillNetWorthGroups: 'budgetpilot.backfill.net_worth_groups',
	netWorthLinesContested: 'budgetpilot.net_worth.lines_contested',
	netWorthLinksWithdrawn: 'budgetpilot.net_worth.links_withdrawn',
	datesTotal: 'budgetpilot.dates.total',
	datesCounts: 'budgetpilot.dates.counts',
	datesFirstStorableYear: 'budgetpilot.dates.first_storable_year',
	databaseOwnsDatabase: 'budgetpilot.database.owns_database',
	databaseBootstrapRole: 'budgetpilot.database.bootstrap_role',

	// Request-time subsystems.
	bankConnectionId: 'budgetpilot.bank.connection_id',
	bankProviderCode: 'budgetpilot.bank.provider_code',
	rulesReason: 'budgetpilot.rules.reason',
	rulesSource: 'budgetpilot.rules.source',
	rulesKey: 'budgetpilot.rules.key',
	importStage: 'budgetpilot.import.stage',
	importLandedRows: 'budgetpilot.import.landed_rows',
	countsKind: 'budgetpilot.transactions.counts_kind',

	// Authentication events (L3). The client and the user only as keyed hashes (`pseudonym.ts`):
	// never OpenTelemetry's `client.address` or `user.id`, which name the raw values.
	userPseudonym: 'budgetpilot.user.pseudonym',
	clientPseudonym: 'budgetpilot.client.pseudonym',
	clientSubnetPseudonym: 'budgetpilot.client.subnet_pseudonym',
	clientSubnetPrefixLength: 'budgetpilot.client.subnet_prefix_length',
	authnStep: 'budgetpilot.authn.step',
	authnReason: 'budgetpilot.authn.reason',
	authnFactor: 'budgetpilot.authn.factor',
	authnMethod: 'budgetpilot.authn.method',
	authnAction: 'budgetpilot.authn.action',
	// What changed in how an account signs in (#938, #1082).
	authnChange: 'budgetpilot.authn.change',
	// How many access tokens an event ended, and what ended them (#1523).
	tokenCount: 'budgetpilot.token.count',
	// The access token a line is about (#1731, #1951): its row id, never the token nor its name.
	tokenId: 'budgetpilot.token.id',
	tokenRevokedBy: 'budgetpilot.token.revoked_by',
	// Who says it holds the token (#1951), and which setting turned a request away.
	apiClient: 'budgetpilot.api.client',
	apiReason: 'budgetpilot.api.reason',
	// When the operator reset a password on the server (#1792): the line can come much later.
	authnResetAt: 'budgetpilot.authn.password_reset_at',
	authnFactorResetAt: 'budgetpilot.authn.two_factor_reset_at',
	rateLimitKind: 'budgetpilot.ratelimit.kind',
	rateLimitCounter: 'budgetpilot.ratelimit.counter',
	sessionReason: 'budgetpilot.session.reason',
	sessionCount: 'budgetpilot.session.count',
	// How many stored sessions the startup step shortened to the settings in force (#1087).
	sessionShortened: 'budgetpilot.session.shortened',
	cryptPurpose: 'budgetpilot.crypt.purpose',

	// Authorization events (L4a). The target as a keyed hash under the same key as the actor's, so a
	// target's later lines join.
	authzReason: 'budgetpilot.authz.reason',
	authzReference: 'budgetpilot.authz.reference',
	adminAction: 'budgetpilot.admin.action',
	targetUserPseudonym: 'budgetpilot.target.user_pseudonym',

	// Control bypass (L4b): a redirect the guard refused, as closed values only, never the host.
	redirectReason: 'budgetpilot.redirect.reason',
	redirectUpstream: 'budgetpilot.redirect.upstream',
	// One ECB reference-rate run (#1452): which file, how it ended, and counts. Never a rate.
	ratesFile: 'budgetpilot.rates.file',
	ratesOutcome: 'budgetpilot.rates.outcome',
	ratesStored: 'budgetpilot.rates.stored',
	ratesRefused: 'budgetpilot.rates.refused',
	ratesSkipped: 'budgetpilot.rates.skipped',
	pricesSource: 'budgetpilot.prices.source',
	pricesOutcome: 'budgetpilot.prices.outcome',
	pricesTaken: 'budgetpilot.prices.taken',
	pricesRefused: 'budgetpilot.prices.refused',
	// One question put to the assistant (#1995). Never the question, a label, an amount or the answer.
	assistantOutcome: 'budgetpilot.assistant.outcome',
	assistantFailure: 'budgetpilot.assistant.failure',
	assistantProvider: 'budgetpilot.assistant.provider',
	assistantModel: 'budgetpilot.assistant.model',
	assistantGenerations: 'budgetpilot.assistant.generations',
	assistantTools: 'budgetpilot.assistant.tools',
	assistantPromptTokens: 'budgetpilot.assistant.prompt_tokens',
	assistantOutputTokens: 'budgetpilot.assistant.output_tokens',
	// One message sent outside the app (#1458): which kind of service and how it ended. Never its
	// address or host, which the member chose, nor what it said.
	alertPushService: 'budgetpilot.alerts.push_service',
	alertPushOutcome: 'budgetpilot.alerts.push_outcome',
	// One mail handed to the operator's server (#1735): what it was for and how it ended. Never to
	// whom, what it said, or what the server answered beyond its three figures.
	mailPurpose: 'budgetpilot.mail.purpose',
	mailOutcome: 'budgetpilot.mail.outcome',
	mailReply: 'budgetpilot.mail.reply',

	// A receipt file the server could not write or remove (#1459): which of the two, never a path.
	receiptOperation: 'budgetpilot.receipt.operation',

	// Data events (L4b-2): what went or left as a closed scope, counts only as buckets.
	dataOperation: 'budgetpilot.data.operation',
	dataScope: 'budgetpilot.data.scope',
	dataExport: 'budgetpilot.data.export',
	dataTransactionsDeleted: 'budgetpilot.data.transactions_deleted',
	dataTransactionsRestored: 'budgetpilot.data.transactions_restored',
	dataRecordsDeleted: 'budgetpilot.data.records_deleted',
	dataTransactionsExported: 'budgetpilot.data.transactions_exported',
	dataReceiptsExported: 'budgetpilot.data.receipts_exported',
	dataTransactionsCreated: 'budgetpilot.data.transactions_created',
	restoreReason: 'budgetpilot.restore.reason',

	// The container start, `boot.mjs`.
	bootDirectory: 'budgetpilot.boot.directory',
	bootUid: 'budgetpilot.boot.uid',
	bootExitCode: 'budgetpilot.boot.exit_code',
	bootDatabaseBytes: 'budgetpilot.boot.database_bytes',
	bootLegacyDatabaseBytes: 'budgetpilot.boot.legacy_database_bytes',
	bootFreeBytes: 'budgetpilot.boot.free_bytes',
	bootUpdateCopy: 'budgetpilot.boot.update_copy',
	bootUpdateCopyBytes: 'budgetpilot.boot.update_copy_bytes',
	bootUpdateCopyMadeAt: 'budgetpilot.boot.update_copy_made_at',
	updateCopyRemovalReason: 'budgetpilot.update_copy.removal_reason',

	// The logger about itself.
	suppressedEvent: 'budgetpilot.log.suppressed_event',
	suppressedCount: 'budgetpilot.log.suppressed_count',
	suppressedWindowSeconds: 'budgetpilot.log.window_seconds',
	suppressedRoute: 'budgetpilot.log.suppressed_route',
	suppressedErrorType: 'budgetpilot.log.suppressed_error_type',
	suppressedStatus: 'budgetpilot.log.suppressed_status',
	droppedBytes: 'budgetpilot.log.dropped_bytes',
	// The log seal (#875): the checkpoint note, and what a start says about its key and its link.
	logCheckpointNote: 'budgetpilot.log.checkpoint.note',
	logSealKeyId: 'budgetpilot.log.seal.key_id',
	logSealHost: 'budgetpilot.log.seal.host',
	logSealPreviousOrigin: 'budgetpilot.log.seal.previous_origin',
	logSealPreviousSize: 'budgetpilot.log.seal.previous_size',
	logSealPreviousRoot: 'budgetpilot.log.seal.previous_root',
	logSealVolumePreviousOrigin: 'budgetpilot.log.seal.volume_previous_origin',
	logSealVolumePreviousSize: 'budgetpilot.log.seal.volume_previous_size',
	logSealVolumePreviousRoot: 'budgetpilot.log.seal.volume_previous_root',
	logSealReason: 'budgetpilot.log.seal.reason',
	consoleMethod: 'budgetpilot.console.method',
	consoleText: 'budgetpilot.console.text'
} as const;

export const EVENT = {
	// OWASP Logging Vocabulary.
	sysStartup: 'sys_startup',
	sysCrash: 'sys_crash',
	sysMonitorDisabled: 'sys_monitor_disabled',
	// OWASP's `crypt_decrypt_fail[userid]`, without the user (above): a stored second-factor secret
	// that the configured key cannot decrypt (#904).
	cryptDecryptFail: 'crypt_decrypt_fail',

	// OWASP Logging Vocabulary, authentication. The vocabulary has no name for a second factor, a
	// re-authentication, a failed registration or a dead session cookie, so those are ours.
	authnLoginSuccess: 'authn_login_success',
	authnLoginFail: 'authn_login_fail',
	rateLimitExceeded: 'excess_rate_limit_exceeded',
	userCreated: 'user_created',
	authnLogout: 'session_logout',
	authnSecondFactorRequired: 'budgetpilot.authn.second_factor_required',
	authnRegisterFail: 'budgetpilot.authn.register_fail',
	authnReauthSuccess: 'budgetpilot.authn.reauth_success',
	authnReauthFail: 'budgetpilot.authn.reauth_fail',
	// #938 and #1082: a change to how an account signs in. The vocabulary names the first alone. Its
	// key leaves the word « password » out, for the reason given below.
	authnMainFactorChange: 'authn_password_change',
	authnSecondFactorChange: 'budgetpilot.authn.second_factor_change',
	// #2030: the address an account signs in with.
	authnEmailChange: 'budgetpilot.authn.email_change',
	// Access tokens (#1523): three names of the vocabulary, and two it has none for.
	authnTokenCreated: 'authn_token_created',
	authnTokenRevoked: 'authn_token_revoked',
	authnTokenReuse: 'authn_token_reuse',
	authnTokenUsed: 'budgetpilot.authn.token_used',
	authnTokenRefused: 'budgetpilot.authn.token_refused',
	// #1792: `scripts/reset-password.mjs`, run by whoever holds the server. These keys leave the word
	// « password » out: CodeQL takes a property named so for a password, hashed too weakly by the seal.
	authnResetOnServer: 'budgetpilot.authn.password_reset_on_server',
	authnFactorResetOnServer: 'budgetpilot.authn.two_factor_reset_on_server',
	authnResetLogFailed: 'budgetpilot.authn.password_reset_log_failed',
	sessionInvalid: 'budgetpilot.session.invalid',
	sessionsRevoked: 'budgetpilot.session.revoked',
	sessionSettingsApplied: 'budgetpilot.session.settings_applied',

	// OWASP Logging Vocabulary, authorization, without the user the vocabulary appends (L4a).
	authzFail: 'authz_fail',
	authzAdmin: 'authz_admin',
	// The API, or assistants on it, turned off or read-only (#1951): nobody's right is in question.
	apiRefused: 'budgetpilot.api.refused',

	// Control bypass (L4b). The vocabulary has no name for a refused redirect.
	redirectRefused: 'budgetpilot.redirect.refused',

	// A run of the ECB reference-rate fetch that made a request (#1452).
	ratesFetch: 'budgetpilot.rates.fetch',
	pricesFetch: 'budgetpilot.prices.fetch',
	// One question put to the assistant (#1995): how it ended and what it cost, never what was asked.
	assistantQuestion: 'budgetpilot.assistant.question',
	alertPush: 'budgetpilot.alerts.push',
	mailSend: 'budgetpilot.mail.send',

	// A receipt file the disk refused to take or to give up (#1459).
	receiptStorageFailed: 'budgetpilot.receipt.storage_failed',

	// OWASP Logging Vocabulary, data events (L4b-2), without the user the vocabulary appends.
	sensitiveDelete: 'sensitive_delete',
	sensitiveRead: 'sensitive_read',
	// #1087: a bank connection stored or renewed, and what a sync wrote.
	sensitiveCreate: 'sensitive_create',
	sensitiveUpdate: 'sensitive_update',
	inputValidationFail: 'input_validation_fail',

	configOriginSet: 'budgetpilot.config.origin_set',
	configOriginUnset: 'budgetpilot.config.origin_unset',
	configTrustedProxiesUnset: 'budgetpilot.config.trusted_proxies_unset',
	// An address the proxy hid, met at a sign-in (#1435).
	configClientAddressHidden: 'budgetpilot.config.client_address_hidden',
	configInsecureCookies: 'budgetpilot.config.insecure_cookies',
	configBootstrapTokenEmpty: 'budgetpilot.config.bootstrap_token_empty',
	configBoundChanged: 'budgetpilot.config.bound_changed',
	configLogLevelChanged: 'budgetpilot.config.log_level_changed',
	configEnvFileExposed: 'budgetpilot.config.env_file_exposed',
	configModelHostRemote: 'budgetpilot.config.model_host_remote',
	// The settings an administrator changes on /admin (#1737).
	configSettingChanged: 'budgetpilot.config.setting_changed',
	configSettingStored: 'budgetpilot.config.setting_stored',

	// The instance-wide AI kill switch (#986, AISVS 1.0 C12.4.3).
	aiInferenceHalted: 'budgetpilot.ai.inference_halted',
	aiInferenceResumed: 'budgetpilot.ai.inference_resumed',

	requestFailed: 'budgetpilot.request.failed',
	requestNotFound: 'budgetpilot.request.not_found',

	backfillStarted: 'budgetpilot.backfill.started',
	backfillProgress: 'budgetpilot.backfill.progress',
	backfillCompleted: 'budgetpilot.backfill.completed',
	backfillLockWait: 'budgetpilot.backfill.lock_wait',
	backfillMergesBlocked: 'budgetpilot.backfill.merges_blocked',
	netWorthLinksWithdrawn: 'budgetpilot.net_worth.links_withdrawn',
	datesCheckFailed: 'budgetpilot.dates.check_failed',
	datesOutsideStorableRange: 'budgetpilot.dates.outside_storable_range',
	databaseOverprivileged: 'budgetpilot.database.overprivileged',

	bankBalanceFetchFailed: 'budgetpilot.bank.balance_fetch_failed',
	bankConsentWithdrawalFailed: 'budgetpilot.bank.consent_withdrawal_failed',
	rulesCatalogEntrySkipped: 'budgetpilot.rules.catalog_entry_skipped',
	importWriteFailed: 'budgetpilot.import.write_failed',
	importAccountNotRemembered: 'budgetpilot.import.account_not_remembered',
	transactionsCountsUnavailable: 'budgetpilot.transactions.counts_unavailable',

	bootLegacyDatabaseAdopted: 'budgetpilot.boot.legacy_database_adopted',
	bootEmptyDatabaseRemoved: 'budgetpilot.boot.empty_database_removed',
	bootTwoDatabases: 'budgetpilot.boot.two_databases',
	bootDataDirReadOnly: 'budgetpilot.boot.data_dir_read_only',
	bootDataDirNotWritable: 'budgetpilot.boot.data_dir_not_writable',
	bootDataDirUnusable: 'budgetpilot.boot.data_dir_unusable',
	bootUpdateCopied: 'budgetpilot.boot.update_copied',
	bootUpdateCopyKept: 'budgetpilot.boot.update_copy_kept',
	bootUpdateNotCopied: 'budgetpilot.boot.update_not_copied',
	bootUpdateCopyFailed: 'budgetpilot.boot.update_copy_failed',
	bootMigrateFailed: 'budgetpilot.boot.migrate_failed',
	bootSecretsRefused: 'budgetpilot.boot.secrets_refused',
	updateCopyRemoved: 'budgetpilot.update_copy.removed',
	updateCopyRemoveFailed: 'budgetpilot.update_copy.remove_failed',
	plannerStatsFailed: 'budgetpilot.database.planner_stats_failed',

	logSuppressed: 'budgetpilot.log.suppressed',
	logLineTooLong: 'budgetpilot.log.line_too_long',
	logCheckpoint: 'budgetpilot.log.checkpoint',
	logSealStarted: 'budgetpilot.log.seal_started',
	logSealUnavailable: 'budgetpilot.log.seal_unavailable',
	consoleOutput: 'budgetpilot.console.output'
} as const;

export type EventName = (typeof EVENT)[keyof typeof EVENT];
export type AttributeName = (typeof ATTRIBUTE)[keyof typeof ATTRIBUTE];

/** `service.name` on every line, so a collector receiving several applications can tell them apart. */
export const SERVICE_NAME = 'budgetpilot';
