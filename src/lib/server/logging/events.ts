import { ATTRIBUTE as A, EVENT as E, type EventName } from './names.ts';
import type { IntegerSettingName } from '../env/settings.ts';
import type { ReauthAction } from '../auth/reauth.ts';
import type { LocalLlmFailureCode } from '../../domain/failureCodes.ts';
import type { LogPseudonym, LogSubnetPseudonym, LogUserPseudonym } from './pseudonym.ts';

/**
 * Every event this application can write, as a type: the only way to put a line in the log is to
 * build one of these, so a field that is not declared here cannot be written (#250).
 *
 * WHAT A FIELD MAY BE. A closed set, a number, a boolean, a server-generated identifier, a value
 * checked against a pattern (an error class or code), or text this application or its operator
 * wrote (the configured `ORIGIN`, an `OperatorFacingError` message, a shipped rule file's name).
 * No field carries text a visitor or a remote host chose, with one exception named in the
 * registry below: `budgetpilot.console.text`, which is what third-party code printed, capped and
 * escaped, because our own code is forbidden `console` by the lint rule.
 *
 * WHAT A FIELD IS, by the classification in `docs/explanation/data-classification.md`. Every
 * attribute has its level in REGISTRY, and the type of REGISTRY makes an attribute without one a
 * compile error. Secret, Financial and Personal may not appear in a log at all, so they are not
 * members of `LogLevel` and cannot be declared.
 *
 * Imported by `boot.mjs` as TypeScript source: erasable syntax only, relative imports only.
 */

/**
 * The classification levels a log field may hold. Secret, Financial and Personal may never be
 * logged. « Not classified » is for text the application does not choose and so cannot give a
 * level to (rule 2 of the data classification), and logInventory.spec.ts allows it on one field
 * only, `budgetpilot.console.text`.
 */
export type LogLevel = 'Operational' | 'Pseudonymous' | 'Not classified';

export type Severity = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

/** What `loggableError` (server/errors.ts) returns, under the names the log writes it as. */
export interface ErrorFields {
	[A.errorType]: string;
	[A.errorCode]?: string;
	[A.errorOperatorMessage]?: string;
}

/** Why sealing is off for this start although `BP_LOG_SEAL=on` (#875). */
export type SealUnavailableReason =
	| 'dir_unset'
	| 'key_unreadable'
	| 'key_exposed'
	| 'key_invalid'
	| 'keygen_failed'
	| 'dir_unwritable';

/** Why the server deleted the copy made before an update (#1752). */
export type UpdateCopyRemovalReason = 'expired' | 'account_deleted' | 'switched_off';

export type BackfillName =
	'name_keys' | 'dedupe_key_hashes' | 'dedupe_key_recompute' | 'statement_accounts' | 'search_text';

/** Every whole-number setting, from the settings registry (R14): each one can depart from its default. */
export type BoundName = IntegerSettingName;

/**
 * THE AUTHENTICATION EVENTS (L3, #936). Who and where are fields of their own types, built only in
 * `logging/authn.ts`: the client as `LogPseudonym`, its subscriber network as `LogSubnetPseudonym`
 * with the width it was computed at, the account as `LogUserPseudonym`. The subnet fields are
 * declared on the three events that signal an attack and on no other, so a success, a sign-out or a
 * session event cannot be given one: data minimisation, GDPR Article 5(1)(c), as ruled on #936.
 */
interface ClientPseudonymField {
	[A.clientPseudonym]: LogPseudonym;
}

/**
 * The subnet fields, forbidden. Intersected into every authentication event that is not an attack
 * event, so a SPREAD of `AttackClientFields` into one is a compile error too: TypeScript does not
 * check a spread for excess properties, and a declared `?: never` is checked (measured on L3: with
 * plain `ClientFields`, the helper building a success from `attackClient` compiled).
 */
export interface NoSubnetFields {
	[A.clientSubnetPseudonym]?: never;
	[A.clientSubnetPrefixLength]?: never;
}

export type ClientFields = ClientPseudonymField & NoSubnetFields;

export interface AttackClientFields extends ClientPseudonymField {
	[A.clientSubnetPseudonym]: LogSubnetPseudonym;
	[A.clientSubnetPrefixLength]: number;
}

export interface UserFields {
	[A.userPseudonym]: LogUserPseudonym;
}

/** The limiter kinds that are authentication (R1): the only ones whose refusal carries the client. */
export type AuthAttemptKind =
	'LOGIN' | 'MFA' | 'REGISTER' | 'INVITE' | 'REAUTH' | 'PASSWORD_CHANGE' | 'PASSWORD_RESET';

/**
 * The refusals that bound a member's expensive work (L4b): their line names the user, never the
 * client (R1). `BANK_SYNC` is not the limiter: it is the six-hour interval of one bank connection,
 * whose `subject` counter is that connection's own. `RECEIPT` is the gate files are received through,
 * counted in memory.
 */
export type WorkAttemptKind =
	| 'IMPORT'
	| 'BANK_SYNC_START'
	| 'BANK_SYNC'
	| 'ALERT_PUSH'
	| 'MAIL_TEST'
	| 'PRICE_LOOKUP'
	| 'API'
	| 'RECEIPT'
	| 'EXPORT';

/** Why the redirect guard refused (L4b): closed, so the host the remote chose is never written. */
export type RedirectRefusal = 'target_not_allowed' | 'unresolvable_location' | 'too_many_redirects';

/** Which outbound path the guard was protecting. */
export type RedirectUpstream =
	'bank_provider' | 'model_host' | 'reference_rates' | 'price_source' | 'alert_push';

/** How sending one message to a member's push service ended (#1458). */
export type AlertPushOutcome = 'sent' | 'network' | 'status' | 'redirect' | 'gone';

/** What a mail was for (#1735). */
export type MailPurpose = 'test' | 'code' | 'alert' | 'reset_link' | 'security_notice';

/** How handing one mail to the operator's server ended (#1735). */
export type MailOutcome =
	| 'sent'
	| 'unreachable'
	| 'no_answer'
	| 'encryption'
	| 'certificate'
	| 'login'
	| 'sender'
	| 'recipient'
	| 'refused';

/** How asking the price source for what was due ended (#1955). */
export type PricesFetchOutcome = 'done' | 'network' | 'status' | 'limit' | 'refused' | 'unreadable';

/** How a question to the assistant ended (#1995): `withheld` is a sentence the app refused to show. */
export type AssistantOutcome = 'answered' | 'withheld' | 'failed' | 'cancelled' | 'error';

/** How one ECB reference-rate request ended (#1452). */
export type RatesFetchOutcome =
	'stored' | 'network' | 'status' | 'too_large' | 'refused_file' | 'not_stored';

/** Which of a refused attempt's counters was full: the client's, the subject's, or both. */
export type RateLimitCounter = 'address' | 'subject' | 'both';

export type LoginFailure =
	| { [A.authnStep]: 'password'; [A.authnReason]: 'unknown_account' }
	| ({
			[A.authnStep]: 'password';
			[A.authnReason]: 'wrong_password' | 'superseded' | 'suspended' | 'temporary_password_ended';
	  } & UserFields)
	| ({
			[A.authnStep]: 'second_factor';
			[A.authnReason]:
				| 'wrong_code'
				| 'reused_code'
				| 'wrong_recovery_code'
				| 'unrecognised_code'
				| 'unreadable_secret'
				| 'superseded'
				| 'temporary_password_ended';
	  } & UserFields);

export type SignInFactor = 'password' | 'totp' | 'recovery_code';
/** What allowed a sensitive action: a factor judged now, or the window an earlier one opened. */
export type ReauthFactor = SignInFactor | 'recent_confirmation';
export type RegistrationMethod = 'bootstrap' | 'backfill' | 'open' | 'invitation';
export type RegistrationFailure =
	| 'invitation_invalid'
	| 'unavailable'
	| 'email_mismatch'
	| 'bootstrap_token_invalid'
	| 'email_taken'
	| 'invitation_consumed';
export type ReauthFailure =
	'wrong_password' | 'wrong_code' | 'reused_code' | 'wrong_recovery_code' | 'unreadable_secret';
export type DeadSessionReason = 'unknown' | 'revoked' | 'expired' | 'idle';
/** Why a presented access token was refused (#1523). A revoked one is `authn_token_reuse` instead. */
export type TokenRefusal =
	'malformed' | 'unknown' | 'expired' | 'password_change_required' | 'two_factor_required';
/** What ended access tokens: the member on their page, or a change that ends the other sessions. */
export type TokenRevocation =
	| 'member'
	| 'other_sessions_ended'
	| 'password_reset_by_admin'
	| 'password_reset_by_mail'
	| 'suspended_by_admin'
	| 'sessions_ended_by_admin';
/** Where a member changed their password (#938): in the settings, or in place of a temporary one. By mail, it is `reset_by_mail` (#2029). */
export type PasswordChange = 'settings' | 'temporary_password';
export type SecondFactorChange = 'enabled' | 'replaced' | 'disabled';
/** Whether a member's new address (#2030) answered with its code, or no mail server could ask it. */
export type EmailChange = 'confirmed' | 'unconfirmed';
/** Who holds the token, as the `User-Agent` says (#1951): declared, never proven. */
export type ApiClient = 'assistant' | 'other';
/** The setting that turned an API request away, whoever asked. */
export type ApiRefusalReason =
	'api_off' | 'api_read_only' | 'assistants_off' | 'assistants_read_only';

/**
 * THE AUTHORIZATION EVENTS (L4a, part of #250), built only in `logging/authz.ts`. Neither carries
 * the client or its subnet (R1 on #841: the client only on authentication events and the
 * authentication limiter refusal), and the `?: never` keys make a SPREAD of client fields a compile
 * error too, for the reason given on `NoSubnetFields`.
 */
export type NoClientFields = { [A.clientPseudonym]?: never } & NoSubnetFields;

/** The closed kind of a client-supplied reference that failed its userId-scoped lookup. */
export type AuthzReference =
	| 'transaction'
	| 'split_category'
	| 'rule'
	| 'category'
	| 'tag'
	| 'session'
	| 'column_mapping'
	| 'import_batch'
	| 'account'
	| 'net_worth_account'
	| 'investment_position'
	| 'budget'
	| 'savings_goal'
	| 'scheduled_transaction'
	| 'member_rate'
	| 'bill_action'
	| 'bank_connection'
	| 'bank_authorization'
	| 'remembered_account'
	| 'nature_mapping'
	| 'access_token'
	| 'api_deletion'
	| 'alert_device'
	| 'receipt';

export type AuthzReason = 'not_found_or_not_owned' | 'role_required' | 'scope_missing';

/**
 * The reference kind is present exactly when the reason is a reference that did not resolve. The
 * second member declares no `[A.authzReference]?: never`: measured on L4a, an optional key in one
 * member of a union keyed by computed names widens the other member's literal to `string`, so a
 * well-formed line stopped compiling. The excess-property check on the discriminated member still
 * refuses a reference written beside `role_required`.
 */
export type AuthzFailure =
	| { [A.authzReason]: 'not_found_or_not_owned'; [A.authzReference]: AuthzReference }
	| { [A.authzReason]: 'role_required' }
	| { [A.authzReason]: 'scope_missing'; [A.tokenId]: string };

/** The admin actions that name an account as their target. */
export type TargetedAdminAction =
	| 'delete_user'
	| 'reset_password'
	| 'create_account'
	| 'grant_admin'
	| 'revoke_admin'
	| 'suspend_user'
	| 'reactivate_user'
	| 'end_sessions';
/** The admin actions that name no account. */
export type UntargetedAdminAction = 'create_invitation' | 'revoke_invitation' | 'change_pdf_style';
export type AdminAction = TargetedAdminAction | UntargetedAdminAction;

/** The target's pseudonym on the actions that have one, and on no other (same shape as above). */
export type AdminActionFields =
	| { [A.adminAction]: TargetedAdminAction; [A.targetUserPseudonym]: LogUserPseudonym }
	| { [A.adminAction]: UntargetedAdminAction };

/**
 * THE DATA EVENTS (L4b-2, part of #250), built only in `logging/data.ts`. A line says WHAT WENT
 * (or left, for an export) as a closed scope the constructor derives from the operation, and a
 * count only qualifies it, as a bucket (owner ruling 2026-10-27: a restore or an account deletion
 * that wipes everything else can log 0). No name, label, id or file name: only closed values and
 * the pseudonyms.
 */
export type CountBucket = '0' | '1' | '2-9' | '10-99' | '100-999' | '1000+';

/** The deletions whose line carries the transactions they destroyed. */
export type CountedDeleteOperation =
	'delete_account' | 'import_cancel' | 'import_replace' | 'delete_transaction';
/** The deletions whose line carries no count. */
export type UncountedDeleteOperation =
	| 'delete_category'
	| 'delete_rule'
	| 'delete_tag'
	| 'delete_budget'
	| 'delete_column_mapping'
	| 'forget_remembered_account'
	| 'delete_nature_mapping'
	| 'delete_bank_connection'
	| 'undo_bill_action'
	| 'overrule_remembered_account'
	| 'delete_net_worth_account'
	| 'delete_savings_goal'
	| 'delete_scheduled_transaction'
	| 'delete_member_rate'
	| 'delete_receipt';
/** The prunes: records an edit or a write left with no use, counted under one field (rev 3b). */
export type PruneOperation = 'prune_tags' | 'prune_bill_actions';
export type SensitiveDeleteOperation =
	CountedDeleteOperation | 'delete_user' | 'restore' | PruneOperation | UncountedDeleteOperation;

export type DataScope =
	| 'account'
	| 'account_records'
	| 'import'
	| 'transaction'
	| 'category'
	| 'rule'
	| 'tag'
	| 'budget'
	| 'column_mapping'
	| 'remembered_account'
	| 'nature_mapping'
	| 'bank_connection'
	| 'bill_action'
	| 'net_worth_account'
	| 'savings_goal'
	| 'scheduled_transaction'
	| 'member_rate'
	| 'api_deletion'
	| 'alert_settings'
	| 'statement_account'
	| 'receipt'
	| 'selection';

/** What the disk refused: taking a receipt's file, or giving it up. */
export type ReceiptOperation = 'write' | 'remove';

export type DataExport =
	| 'backup'
	| 'transactions_csv'
	| 'transactions_xlsx'
	| 'transactions_pdf'
	| 'transactions_ofx'
	| 'transactions_qif'
	| 'transactions_json';

/**
 * The creations and updates logged so far (#1087): a bank connection stored or renewed, what a sync
 * or a file import wrote, and each record a member creates. #1080 extends the update set. A count is
 * `unknown` when the ledger could not be read after a failure, never a figure taken from an
 * accumulator.
 */
export type UncountedCreateOperation =
	| 'connect_bank'
	| 'create_transaction'
	| 'save_budget'
	| 'create_category'
	| 'restore_default_categories'
	| 'create_rule'
	| 'restore_default_rules'
	| 'create_net_worth_account'
	| 'create_savings_goal'
	| 'create_scheduled_transaction'
	| 'mark_bill_paid'
	| 'ignore_bill_occurrence'
	| 'exclude_bill_stream'
	| 'create_statement_account'
	| 'create_tag'
	| 'create_member_rate'
	| 'attach_receipt'
	| 'keep_receipt';
export type CountedCreateOperation = 'sync_bank_connection' | 'import_file';
export type SensitiveCreateOperation = UncountedCreateOperation | CountedCreateOperation;
export type SensitiveUpdateOperation =
	| 'renew_bank_connection'
	| 'change_kept_amount_sign'
	| 'reconcile_account'
	| 'reset_reconciliation'
	| 'unlock_reconciled'
	| 'bring_back_deleted'
	| 'update_transaction'
	| 'update_budget'
	| 'update_net_worth_account'
	| 'update_category'
	| 'update_tag'
	| 'update_statement_account'
	| 'update_savings_goal'
	| 'update_rule'
	| 'apply_rules'
	| 'update_scheduled_transaction'
	| 'update_alert_settings'
	| 'update_member_rate'
	| 'link_receipt'
	| 'unlink_receipt'
	| 'ask_deletion'
	| 'keep_deletion';

/**
 * Why a restore file was refused by its integrity check: the suffix of the message key each
 * `BackupImportError` throw site uses (`settings_backup_error_<reason>`), closed so the log never
 * carries the message, which names ids from the file.
 */
export type BackupIntegrityReason =
	| 'invalid_column_mapping'
	| 'costly_category_rule'
	| 'unknown_rule_account'
	| 'too_many_column_mappings'
	| 'duplicate_column_mapping'
	| 'unknown_net_worth_account_link'
	| 'unknown_bank_connection_link'
	| 'unknown_account'
	| 'unknown_category'
	| 'unknown_import'
	| 'unknown_tag_transaction'
	| 'unknown_tag'
	| 'tag_count'
	| 'unknown_split_transaction'
	| 'unknown_split_category'
	| 'split_amount'
	| 'split_sum_mismatch'
	| 'split_count'
	| 'unknown_net_worth_account'
	| 'unknown_savings_goal_account'
	| 'transfer_pair'
	| 'unknown_receipt_transaction'
	| 'receipt_count';
/** Why the restore route refused a file before or around the restore itself. */
export type RestoreFileRefusal =
	| 'too_large'
	| 'too_complex'
	| 'invalid_json'
	| 'unsupported_format'
	| 'schema_invalid'
	| 'schema_unreadable'
	| 'date_out_of_range'
	| 'too_many_records'
	| 'duplicate';
export type RestoreRefusal = RestoreFileRefusal | BackupIntegrityReason;

export interface SensitiveDeleteFields {
	[A.dataOperation]: SensitiveDeleteOperation;
	[A.dataScope]: DataScope;
	[A.dataTransactionsDeleted]?: CountBucket;
	[A.dataTransactionsRestored]?: CountBucket;
	[A.dataRecordsDeleted]?: CountBucket;
	[A.targetUserPseudonym]?: LogUserPseudonym;
	/** The token that asked for it (#1804), and who held it when it went at once. */
	[A.tokenId]?: string;
	[A.apiClient]?: ApiClient;
}

export type LogEvent =
	| {
			event: typeof E.sysStartup;
			attributes: {
				[A.serviceVersion]: string;
				[A.configPublicInstance]: 'secure' | 'lan' | 'local';
				[A.configCookiesSecure]: boolean;
				[A.configDatabaseProvider]: 'sqlite' | 'postgresql' | 'mysql';
				[A.configTrustedProxyRanges]: number;
				[A.configOriginSet]: boolean;
				[A.configSecurityLog]: 'on' | 'off' | 'refused';
				[A.configLogLevel]: 'debug' | 'info' | 'warn' | 'refused';
				[A.configLogSeal]: 'off' | 'on' | 'refused';
			};
	  }
	| {
			event: typeof E.sysCrash;
			attributes: ErrorFields & {
				[A.crashOrigin]: 'uncaughtException' | 'unhandledRejection';
				[A.crashSite]?: string;
			};
	  }
	| { event: typeof E.sysMonitorDisabled; attributes: { [A.monitor]: 'security_log' } }
	| { event: typeof E.configOriginSet; attributes: { [A.configOrigin]: string } }
	| { event: typeof E.configOriginUnset; attributes: Record<never, never> }
	| { event: typeof E.configTrustedProxiesUnset; attributes: Record<never, never> }
	| { event: typeof E.configClientAddressHidden; attributes: Record<never, never> }
	| { event: typeof E.configInsecureCookies; attributes: Record<never, never> }
	| { event: typeof E.configBootstrapTokenEmpty; attributes: Record<never, never> }
	| {
			event: typeof E.configBoundChanged;
			attributes: {
				[A.configName]: BoundName;
				[A.configValue]: number;
				[A.configDefault]: number;
				[A.configDirection]: 'raised' | 'lowered';
				[A.configBelowHonestMinimum]: boolean;
			};
	  }
	| { event: typeof E.configLogLevelChanged; attributes: { [A.configLogLevel]: string } }
	| { event: typeof E.configEnvFileExposed; attributes: { [A.configFileMode]: string } }
	| { event: typeof E.configModelHostRemote; attributes: { [A.configModelHost]: string } }
	| {
			event: typeof E.configSettingChanged;
			attributes: UserFields &
				NoSubnetFields & {
					[A.configName]: string;
					[A.configSettingPrevious]: string;
					[A.configSettingValue]: string;
				};
	  }
	| {
			event: typeof E.configSettingStored;
			attributes: {
				[A.configName]: string;
				[A.configSettingValue]: string;
				[A.configSettingApplied]: boolean;
			};
	  }
	| { event: typeof E.aiInferenceHalted; attributes: UserFields & NoSubnetFields }
	| { event: typeof E.aiInferenceResumed; attributes: UserFields & NoSubnetFields }
	| {
			event: typeof E.requestFailed;
			attributes: ErrorFields & {
				[A.httpStatus]: number;
				[A.errorId]: string;
			};
	  }
	| {
			event: typeof E.requestNotFound;
			attributes: { [A.httpStatus]: number; [A.errorId]: string };
	  }
	| { event: typeof E.backfillStarted; attributes: { [A.backfillName]: BackfillName } }
	| {
			event: typeof E.backfillProgress;
			attributes: {
				[A.backfillName]: BackfillName;
				[A.backfillStage]: 'keys' | 'accounts_named' | 'batches_filed';
				[A.backfillCount]: number;
				[A.backfillPending]?: number;
			};
	  }
	| {
			event: typeof E.backfillCompleted;
			attributes: {
				[A.backfillName]: BackfillName;
				[A.backfillCount]: number;
				[A.backfillUnkeyed]?: number;
				[A.backfillBatchesFiled]?: number;
				[A.backfillUsers]?: number;
				[A.backfillRowsMerged]?: number;
				[A.backfillRepointed]?: number;
			};
	  }
	| {
			event: typeof E.backfillLockWait;
			attributes: { [A.backfillName]: string; [A.backfillWaitedSeconds]: number };
	  }
	| {
			event: typeof E.backfillMergesBlocked;
			attributes: { [A.backfillAccountGroups]: number; [A.backfillNetWorthGroups]: number };
	  }
	| {
			event: typeof E.netWorthLinksWithdrawn;
			attributes: { [A.netWorthLinesContested]: number; [A.netWorthLinksWithdrawn]: number };
	  }
	| { event: typeof E.datesCheckFailed; attributes: Record<never, never> }
	| {
			event: typeof E.datesOutsideStorableRange;
			attributes: {
				[A.datesTotal]: number;
				[A.datesCounts]: string;
				[A.datesFirstStorableYear]: number;
			};
	  }
	| {
			event: typeof E.databaseOverprivileged;
			attributes: { [A.databaseOwnsDatabase]: boolean; [A.databaseBootstrapRole]: boolean };
	  }
	| {
			event: typeof E.bankBalanceFetchFailed;
			attributes: {
				[A.bankConnectionId]: string;
				[A.errorType]: 'http_error' | 'sync_failed';
				[A.httpStatus]?: number;
				[A.bankProviderCode]?: string;
			};
	  }
	| {
			event: typeof E.bankConsentWithdrawalFailed;
			attributes: {
				[A.bankConnectionId]: string;
				[A.errorType]: 'http_error' | 'withdrawal_failed';
				[A.httpStatus]?: number;
				[A.bankProviderCode]?: string;
			};
	  }
	| {
			event: typeof E.rulesCatalogEntrySkipped;
			attributes: {
				[A.rulesReason]: 'invalid_schema' | 'duplicate_key' | 'dangerous_regex';
				[A.rulesSource]: string;
				[A.rulesKey]?: string;
			};
	  }
	| {
			event: typeof E.importWriteFailed;
			attributes: ErrorFields & {
				[A.importStage]: 'batch' | 'rows' | 'cleanup';
				[A.importLandedRows]?: number;
				[A.causeType]?: string;
				[A.causeCode]?: string;
			};
	  }
	| { event: typeof E.importAccountNotRemembered; attributes: Record<never, never> }
	| {
			event: typeof E.transactionsCountsUnavailable;
			attributes: { [A.countsKind]: 'tags' | 'splits'; [A.errorType]: string };
	  }
	| { event: typeof E.bootLegacyDatabaseAdopted; attributes: Record<never, never> }
	| { event: typeof E.bootEmptyDatabaseRemoved; attributes: Record<never, never> }
	| {
			event: typeof E.bootTwoDatabases;
			attributes: { [A.bootDatabaseBytes]: number; [A.bootLegacyDatabaseBytes]: number };
	  }
	| {
			event: typeof E.bootDataDirReadOnly;
			attributes: { [A.bootDirectory]: string };
	  }
	| {
			event: typeof E.bootDataDirNotWritable;
			attributes: { [A.bootDirectory]: string; [A.bootUid]: number };
	  }
	| {
			event: typeof E.bootDataDirUnusable;
			attributes: { [A.bootDirectory]: string; [A.bootUid]: number; [A.errorCode]?: string };
	  }
	| {
			event: typeof E.bootUpdateCopied;
			attributes: { [A.bootUpdateCopy]: string; [A.bootUpdateCopyBytes]: number };
	  }
	| {
			event: typeof E.bootUpdateCopyKept;
			attributes: { [A.bootUpdateCopy]: string; [A.bootUpdateCopyMadeAt]: string };
	  }
	| { event: typeof E.bootUpdateNotCopied; attributes: Record<never, never> }
	| {
			event: typeof E.bootUpdateCopyFailed;
			attributes: {
				[A.bootDatabaseBytes]: number;
				[A.bootFreeBytes]?: number;
				[A.errorCode]?: string;
			};
	  }
	| { event: typeof E.bootMigrateFailed; attributes: { [A.bootExitCode]: number } }
	| { event: typeof E.bootSecretsRefused; attributes: { [A.errorOperatorMessage]: string } }
	| {
			event: typeof E.updateCopyRemoved;
			attributes: { [A.updateCopyRemovalReason]: UpdateCopyRemovalReason };
	  }
	| {
			event: typeof E.authnResetLogFailed;
			attributes: { [A.errorType]: string; [A.errorCode]?: string };
	  }
	| {
			event: typeof E.plannerStatsFailed;
			attributes: { [A.errorType]: string; [A.errorCode]?: string };
	  }
	| {
			event: typeof E.updateCopyRemoveFailed;
			attributes: { [A.errorType]: string; [A.errorCode]?: string };
	  }
	| {
			event: typeof E.logSuppressed;
			attributes: {
				[A.suppressedEvent]: EventName;
				[A.suppressedCount]: number;
				[A.suppressedWindowSeconds]: number;
				[A.suppressedStatus]?: number;
				[A.suppressedRoute]?: string;
				[A.suppressedErrorType]?: string;
				[A.assistantOutcome]?: AssistantOutcome;
				// The summarised event's own `floodBy` values, so a summary still says which kind it counted.
				[A.rateLimitKind]?: AuthAttemptKind | WorkAttemptKind;
				[A.rateLimitCounter]?: RateLimitCounter;
				[A.authnReason]?: RegistrationFailure | TokenRefusal;
				[A.sessionReason]?: DeadSessionReason;
				[A.authzReason]?: AuthzReason;
				[A.authzReference]?: AuthzReference;
				[A.userPseudonym]?: LogUserPseudonym;
				[A.redirectReason]?: RedirectRefusal;
				[A.redirectUpstream]?: RedirectUpstream;
				[A.dataOperation]?:
					SensitiveDeleteOperation | SensitiveCreateOperation | SensitiveUpdateOperation;
				[A.dataScope]?: DataScope;
				[A.dataTransactionsDeleted]?: CountBucket;
				[A.dataTransactionsRestored]?: CountBucket;
				[A.dataRecordsDeleted]?: CountBucket;
				[A.dataTransactionsCreated]?: CountBucket | 'unknown';
				[A.tokenId]?: string;
				[A.apiClient]?: ApiClient;
				[A.apiReason]?: ApiRefusalReason;
				[A.targetUserPseudonym]?: LogUserPseudonym;
				[A.dataExport]?: DataExport;
				[A.dataTransactionsExported]?: CountBucket;
				[A.dataReceiptsExported]?: CountBucket;
				[A.restoreReason]?: RestoreRefusal;
				[A.receiptOperation]?: ReceiptOperation;
			};
	  }
	| {
			event: typeof E.logLineTooLong;
			attributes: { [A.suppressedEvent]: string; [A.droppedBytes]: number };
	  }
	| { event: typeof E.logCheckpoint; attributes: { [A.logCheckpointNote]: string } }
	| {
			event: typeof E.logSealStarted;
			attributes: {
				[A.logSealKeyId]: string;
				[A.logSealHost]: string;
				[A.logSealPreviousOrigin]: string;
				[A.logSealPreviousSize]?: number;
				[A.logSealPreviousRoot]?: string;
				[A.logSealVolumePreviousOrigin]: string;
				[A.logSealVolumePreviousSize]?: number;
				[A.logSealVolumePreviousRoot]?: string;
			};
	  }
	| {
			event: typeof E.logSealUnavailable;
			attributes: { [A.logSealReason]: SealUnavailableReason; [A.errorCode]?: string };
	  }
	| {
			event: typeof E.authnLoginSuccess;
			attributes: ClientFields & UserFields & { [A.authnFactor]: SignInFactor };
	  }
	| { event: typeof E.authnSecondFactorRequired; attributes: ClientFields & UserFields }
	| { event: typeof E.authnLoginFail; attributes: AttackClientFields & LoginFailure }
	| {
			event: typeof E.rateLimitExceeded;
			attributes:
				| (AttackClientFields &
						Partial<UserFields> & {
							[A.rateLimitKind]: AuthAttemptKind;
							[A.rateLimitCounter]: RateLimitCounter;
						})
				| (UserFields &
						NoClientFields & {
							[A.rateLimitKind]: WorkAttemptKind;
							[A.rateLimitCounter]: RateLimitCounter;
						});
	  }
	| { event: typeof E.authnLogout; attributes: UserFields & NoSubnetFields }
	| {
			event: typeof E.userCreated;
			attributes: ClientFields & UserFields & { [A.authnMethod]: RegistrationMethod };
	  }
	| {
			event: typeof E.authnRegisterFail;
			attributes: ClientFields & { [A.authnReason]: RegistrationFailure };
	  }
	| {
			event: typeof E.authnReauthSuccess;
			attributes: ClientFields &
				UserFields & { [A.authnAction]: ReauthAction; [A.authnFactor]: ReauthFactor };
	  }
	| {
			event: typeof E.authnReauthFail;
			attributes: AttackClientFields &
				UserFields & { [A.authnAction]: ReauthAction; [A.authnReason]: ReauthFailure };
	  }
	| {
			event: typeof E.authnMainFactorChange;
			attributes: UserFields &
				(
					| (NoClientFields & { [A.authnChange]: PasswordChange })
					| (ClientFields & { [A.authnChange]: 'reset_by_mail' })
				);
	  }
	| {
			event: typeof E.authnSecondFactorChange;
			attributes: UserFields & NoClientFields & { [A.authnChange]: SecondFactorChange };
	  }
	| {
			event: typeof E.authnEmailChange;
			attributes: UserFields & NoClientFields & { [A.authnChange]: EmailChange };
	  }
	| {
			event: typeof E.authnTokenCreated;
			attributes: ClientFields & UserFields & { [A.tokenId]: string };
	  }
	| {
			event: typeof E.authnTokenRevoked;
			attributes: UserFields &
				NoClientFields & {
					[A.tokenRevokedBy]: TokenRevocation;
					[A.tokenCount]: number;
					[A.tokenId]?: string;
				};
	  }
	| {
			event: typeof E.authnResetOnServer;
			attributes: UserFields & NoClientFields & { [A.authnResetAt]: string };
	  }
	| {
			event: typeof E.authnFactorResetOnServer;
			attributes: UserFields & NoClientFields & { [A.authnFactorResetAt]: string };
	  }
	| {
			event: typeof E.authnTokenReuse;
			attributes: AttackClientFields & UserFields & { [A.tokenId]: string };
	  }
	| {
			event: typeof E.authnTokenUsed;
			attributes: ClientFields & UserFields & { [A.tokenId]: string; [A.apiClient]: ApiClient };
	  }
	| {
			event: typeof E.authnTokenRefused;
			attributes: AttackClientFields &
				Partial<UserFields> & { [A.authnReason]: TokenRefusal; [A.tokenId]?: string };
	  }
	| {
			event: typeof E.sessionInvalid;
			attributes: Partial<UserFields> & NoSubnetFields & { [A.sessionReason]: DeadSessionReason };
	  }
	| {
			event: typeof E.sessionsRevoked;
			attributes: UserFields & NoClientFields & { [A.sessionCount]: number };
	  }
	| {
			event: typeof E.cryptDecryptFail;
			attributes: UserFields & NoSubnetFields & { [A.cryptPurpose]: 'totp_secret' };
	  }
	| { event: typeof E.authzFail; attributes: UserFields & NoClientFields & AuthzFailure }
	| { event: typeof E.authzAdmin; attributes: UserFields & NoClientFields & AdminActionFields }
	| {
			event: typeof E.apiRefused;
			attributes: Partial<UserFields> &
				NoClientFields & { [A.apiReason]: ApiRefusalReason; [A.tokenId]?: string };
	  }
	| {
			event: typeof E.ratesFetch;
			attributes: NoClientFields & {
				[A.ratesFile]: 'daily' | '90d' | 'hist';
				[A.ratesOutcome]: RatesFetchOutcome;
				[A.ratesStored]: number;
				[A.ratesRefused]: number;
				[A.ratesSkipped]: number;
			};
	  }
	| {
			event: typeof E.pricesFetch;
			attributes: NoClientFields & {
				[A.pricesSource]: 'yahoo' | 'eodhd' | 'coingecko';
				[A.pricesOutcome]: PricesFetchOutcome;
				[A.pricesTaken]: number;
				[A.pricesRefused]: number;
			};
	  }
	| {
			event: typeof E.assistantQuestion;
			attributes: NoClientFields & {
				[A.assistantOutcome]: AssistantOutcome;
				[A.assistantFailure]?: LocalLlmFailureCode;
				[A.assistantProvider]: 'ollama' | 'openai-compatible';
				[A.assistantModel]: string;
				[A.assistantGenerations]: number;
				[A.assistantTools]: string;
				[A.assistantPromptTokens]: number;
				[A.assistantOutputTokens]: number;
			};
	  }
	| {
			event: typeof E.receiptStorageFailed;
			attributes: ErrorFields & { [A.receiptOperation]: ReceiptOperation };
	  }
	| {
			event: typeof E.alertPush;
			attributes: NoClientFields & {
				[A.alertPushService]: 'ntfy' | 'gotify' | 'apprise' | 'browser';
				[A.alertPushOutcome]: AlertPushOutcome;
			};
	  }
	| {
			event: typeof E.mailSend;
			attributes: NoClientFields & {
				[A.mailPurpose]: MailPurpose;
				/** `limited`: too many to this address today, so the server was not asked (#2031). */
				[A.mailOutcome]: MailOutcome | 'limited';
				[A.mailReply]?: number;
			};
	  }
	| {
			event: typeof E.redirectRefused;
			attributes: NoClientFields & {
				[A.redirectReason]: RedirectRefusal;
				[A.redirectUpstream]: RedirectUpstream;
			};
	  }
	| {
			event: typeof E.sensitiveDelete;
			attributes: UserFields & NoClientFields & SensitiveDeleteFields;
	  }
	| {
			event: typeof E.sensitiveCreate;
			attributes: UserFields &
				NoClientFields & {
					[A.dataOperation]: SensitiveCreateOperation;
					[A.dataScope]: DataScope;
					[A.dataTransactionsCreated]?: CountBucket | 'unknown';
					[A.tokenId]?: string;
					[A.apiClient]?: ApiClient;
				};
	  }
	| {
			event: typeof E.sensitiveUpdate;
			attributes: UserFields &
				NoClientFields & {
					[A.dataOperation]: SensitiveUpdateOperation;
					[A.dataScope]: DataScope;
					[A.tokenId]?: string;
					[A.apiClient]?: ApiClient;
				};
	  }
	| {
			event: typeof E.sessionSettingsApplied;
			attributes: { [A.sessionShortened]: number };
	  }
	| {
			event: typeof E.sensitiveRead;
			attributes: UserFields &
				NoClientFields & {
					[A.dataExport]: DataExport;
					[A.dataScope]: DataScope;
					[A.dataTransactionsExported]: CountBucket;
					/** Only when receipts left beside the file (#1724). */
					[A.dataReceiptsExported]?: CountBucket;
				};
	  }
	| {
			event: typeof E.inputValidationFail;
			attributes: UserFields & NoClientFields & { [A.restoreReason]: RestoreRefusal };
	  }
	| {
			event: typeof E.consoleOutput;
			attributes: {
				[A.consoleMethod]: 'log' | 'info' | 'debug' | 'warn' | 'error' | 'trace' | 'dir';
				[A.consoleText]: string;
			};
	  };

export type AttributesOf<N extends EventName> = Extract<LogEvent, { event: N }>['attributes'];

export interface EventSpec<Attributes> {
	severity: Severity;
	/** One fixed English sentence: what happened and, where an operator can act, what to do. */
	body: string;
	/**
	 * A visitor, or a member, can repeat it cheaply, so repeats inside a window are summarised. An
	 * authentication failure that costs the server a password hash is not: the hash bounds its rate
	 * far below what the window would, and each line names a source (L3).
	 */
	flood: boolean;
	/**
	 * Attributes added to the flood window's key, each a closed set or a keyed hash of a bounded
	 * population, so one cheap repeat cannot summarise away a line of another kind (L3 contradiction
	 * pass: twenty unknown cookies hid the replay of a revoked one). Any member's key of an event
	 * whose attributes are a union, so `authz_fail` can split by a reference only one member carries.
	 */
	floodBy?: readonly (Attributes extends unknown ? keyof Attributes & string : never)[];
	/** A security event in the sense of BP_SECURITY_LOG: dropped when the operator turns it off. */
	security: boolean;
	/** Every attribute the event can carry, with its level; a field declared `never` is not one. */
	attributes: {
		[
			K in keyof Required<Attributes> as [Required<Attributes>[K]] extends [never] ? never : K
		]: LogLevel;
	};
}

const ERROR_LEVELS = {
	[A.errorType]: 'Operational',
	[A.errorCode]: 'Operational',
	[A.errorOperatorMessage]: 'Operational'
} as const;

/**
 * The inventory as data: `docs/logging.md` lists every row of it by hand, and
 * `logInventory.spec.ts` fails when the page and this object disagree.
 */
export const REGISTRY: { [N in EventName]: EventSpec<AttributesOf<N>> } = {
	[E.sysStartup]: {
		severity: 'WARN',
		body: 'BudgetPilot started. The attributes are the security-relevant configuration it started with.',
		flood: false,
		security: false,
		attributes: {
			[A.serviceVersion]: 'Operational',
			[A.configPublicInstance]: 'Operational',
			[A.configCookiesSecure]: 'Operational',
			[A.configDatabaseProvider]: 'Operational',
			[A.configTrustedProxyRanges]: 'Operational',
			[A.configOriginSet]: 'Operational',
			[A.configSecurityLog]: 'Operational',
			[A.configLogLevel]: 'Operational',
			[A.configLogSeal]: 'Operational'
		}
	},
	[E.sysCrash]: {
		severity: 'FATAL',
		body: 'BudgetPilot stopped on an error nothing caught. It exits with status 1.',
		flood: false,
		security: false,
		attributes: { ...ERROR_LEVELS, [A.crashOrigin]: 'Operational', [A.crashSite]: 'Operational' }
	},
	[E.sysMonitorDisabled]: {
		severity: 'WARN',
		body: 'Security event logging is off (BP_SECURITY_LOG=off): authentication, authorization-failure and control-bypass events are not written.',
		flood: false,
		security: false,
		attributes: { [A.monitor]: 'Operational' }
	},
	[E.configOriginSet]: {
		severity: 'WARN',
		body: 'Form submissions are accepted only from this exact origin. If it is not the URL you type in the browser, protocol and port included, every sign-in is refused as cross-site.',
		flood: false,
		security: false,
		attributes: { [A.configOrigin]: 'Operational' }
	},
	[E.configOriginUnset]: {
		severity: 'WARN',
		body: 'ORIGIN is unset, so on a plain-http deployment every form submission fails as cross-site while pages still load. Set ORIGIN to the exact URL you type in the browser (docs/troubleshooting.md).',
		flood: false,
		security: false,
		attributes: {}
	},
	[E.configTrustedProxiesUnset]: {
		severity: 'WARN',
		body: 'TRUSTED_PROXIES is unset, so X-Forwarded-For is not trusted and rate limiting keys on the socket peer. Behind a reverse proxy, set it, or every visitor shares the proxy address (docs/reverse-proxy.md).',
		flood: false,
		security: false,
		attributes: {}
	},
	[E.configClientAddressHidden]: {
		severity: 'WARN',
		body: 'A sign-in reached the app under an address that TRUSTED_PROXIES names as a proxy, so visitors who come the same way cannot be told apart: password and authenticator-code attempts are limited per account only. docs/reverse-proxy.md, « Visitors who share one address », says how to fix it.',
		flood: false,
		security: false,
		attributes: {}
	},
	[E.configInsecureCookies]: {
		severity: 'WARN',
		body: 'PUBLIC_INSTANCE=false: session cookies are sent without the Secure flag. Correct for a private instance on a trusted network over http, unsafe anywhere else.',
		flood: false,
		security: false,
		attributes: {}
	},
	[E.configBootstrapTokenEmpty]: {
		severity: 'WARN',
		body: 'BOOTSTRAP_TOKEN is empty while REGISTRATION_MODE=admin_only: no account can be created except through an invitation link from the admin panel.',
		flood: false,
		security: false,
		attributes: {}
	},
	[E.configBoundChanged]: {
		severity: 'WARN',
		body: 'An operator bound differs from its default. docs/configuration.md says what the bound protects and what each direction costs.',
		flood: false,
		security: false,
		attributes: {
			[A.configName]: 'Operational',
			[A.configValue]: 'Operational',
			[A.configDefault]: 'Operational',
			[A.configDirection]: 'Operational',
			[A.configBelowHonestMinimum]: 'Operational'
		}
	},
	[E.configLogLevelChanged]: {
		severity: 'WARN',
		body: 'BP_LOG_LEVEL differs from its default of info.',
		flood: false,
		security: false,
		attributes: { [A.configLogLevel]: 'Operational' }
	},
	[E.configEnvFileExposed]: {
		severity: 'WARN',
		body: 'The .env file in the working directory can be read or written by other accounts on this machine. It holds the secrets, and whoever can write it can change DATABASE_URL or ORIGIN. Run chmod 600 .env.',
		flood: false,
		security: false,
		attributes: { [A.configFileMode]: 'Operational' }
	},
	[E.configModelHostRemote]: {
		severity: 'WARN',
		body: 'LLM_BASE_URL names a model server that is not on this machine, so whatever a feature sends the model leaves this machine for that host. Nothing to do if you chose that host; otherwise point LLM_BASE_URL at a local server.',
		flood: false,
		security: false,
		attributes: { [A.configModelHost]: 'Operational' }
	},
	// WARN and not a security event, so no setting can drop the record of who changed one (#1737).
	[E.configSettingChanged]: {
		severity: 'WARN',
		body: 'An admin changed a setting on the admin page, after confirming their access. It is in force for the whole instance.',
		flood: false,
		security: false,
		attributes: {
			[A.userPseudonym]: 'Pseudonymous',
			[A.configName]: 'Operational',
			[A.configSettingPrevious]: 'Operational',
			[A.configSettingValue]: 'Operational'
		}
	},
	[E.configSettingStored]: {
		severity: 'WARN',
		body: 'A setting was changed on the admin page and differs from its default. When not applied, .env says otherwise, BP_ADMIN_SETTINGS is off, or this version no longer accepts the value.',
		flood: false,
		security: false,
		attributes: {
			[A.configName]: 'Operational',
			[A.configSettingValue]: 'Operational',
			[A.configSettingApplied]: 'Operational'
		}
	},
	// Both WARN, the strictest level `BP_LOG_LEVEL` accepts, and neither a security event, so no
	// setting can drop the record C12.4.3 asks for (#986, design pass F1).
	[E.aiInferenceHalted]: {
		severity: 'WARN',
		body: 'An admin halted AI inference for the whole instance: the model call running was stopped, and every new one is refused until an admin resumes it on the admin page.',
		flood: false,
		security: false,
		attributes: { [A.userPseudonym]: 'Pseudonymous' }
	},
	[E.aiInferenceResumed]: {
		severity: 'WARN',
		body: 'An admin resumed AI inference for the whole instance after entering their password again: model calls can run again.',
		flood: false,
		security: false,
		attributes: { [A.userPseudonym]: 'Pseudonymous' }
	},
	[E.requestFailed]: {
		severity: 'ERROR',
		body: 'A request failed on an unexpected error. The error id is the reference the visitor was shown.',
		flood: true,
		security: false,
		attributes: { ...ERROR_LEVELS, [A.httpStatus]: 'Operational', [A.errorId]: 'Operational' }
	},
	[E.requestNotFound]: {
		severity: 'INFO',
		body: 'A request matched no page.',
		flood: true,
		security: false,
		attributes: { [A.httpStatus]: 'Operational', [A.errorId]: 'Operational' }
	},
	[E.authnLoginSuccess]: {
		severity: 'INFO',
		body: 'A sign-in succeeded and a session was created.',
		flood: false,
		security: true,
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.userPseudonym]: 'Pseudonymous',
			[A.authnFactor]: 'Operational'
		}
	},
	[E.authnSecondFactorRequired]: {
		severity: 'INFO',
		body: 'A password was accepted and the account asks for its second factor.',
		flood: false,
		security: true,
		attributes: { [A.clientPseudonym]: 'Pseudonymous', [A.userPseudonym]: 'Pseudonymous' }
	},
	[E.authnLoginFail]: {
		severity: 'WARN',
		body: 'A sign-in failed. The step and the reason say where.',
		flood: false,
		security: true,
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.clientSubnetPseudonym]: 'Pseudonymous',
			[A.clientSubnetPrefixLength]: 'Operational',
			[A.userPseudonym]: 'Pseudonymous',
			[A.authnStep]: 'Operational',
			[A.authnReason]: 'Operational'
		}
	},
	[E.rateLimitExceeded]: {
		severity: 'WARN',
		body: 'An attempt was refused because it came too often. The kind says which: a sign-in step, a password change, an import, a bank connection, a bank sync, a receipt, an export, a test of alerts sent to a phone, a code or a test by mail, a search for a price, or the API. The counter says whether the client, or the account, challenge, session or connection it aimed at, was full.',
		flood: true,
		security: true,
		floodBy: [A.rateLimitKind, A.rateLimitCounter, A.userPseudonym],
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.clientSubnetPseudonym]: 'Pseudonymous',
			[A.clientSubnetPrefixLength]: 'Operational',
			[A.userPseudonym]: 'Pseudonymous',
			[A.rateLimitKind]: 'Operational',
			[A.rateLimitCounter]: 'Operational'
		}
	},
	[E.authnLogout]: {
		severity: 'INFO',
		body: 'A person signed out and their session was ended.',
		flood: false,
		security: true,
		attributes: { [A.userPseudonym]: 'Pseudonymous' }
	},
	[E.userCreated]: {
		severity: 'WARN',
		body: 'An account was created by registration. A visitor who was not signed in is signed in to it.',
		flood: false,
		security: true,
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.userPseudonym]: 'Pseudonymous',
			[A.authnMethod]: 'Operational'
		}
	},
	[E.authnRegisterFail]: {
		severity: 'WARN',
		body: 'A registration was refused.',
		flood: true,
		security: true,
		floodBy: [A.authnReason],
		attributes: { [A.clientPseudonym]: 'Pseudonymous', [A.authnReason]: 'Operational' }
	},
	[E.authnReauthSuccess]: {
		severity: 'INFO',
		body: 'A signed-in person confirmed a sensitive action, now or earlier in the same session (`recent_confirmation`).',
		flood: false,
		security: true,
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.userPseudonym]: 'Pseudonymous',
			[A.authnAction]: 'Operational',
			[A.authnFactor]: 'Operational'
		}
	},
	[E.authnReauthFail]: {
		severity: 'WARN',
		body: 'A re-authentication before a sensitive action failed.',
		flood: false,
		security: true,
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.clientSubnetPseudonym]: 'Pseudonymous',
			[A.clientSubnetPrefixLength]: 'Operational',
			[A.userPseudonym]: 'Pseudonymous',
			[A.authnAction]: 'Operational',
			[A.authnReason]: 'Operational'
		}
	},
	[E.authnMainFactorChange]: {
		severity: 'INFO',
		body: 'A member changed their password. The field says whether in the settings, in place of a temporary one or with a link sent by email.',
		flood: false,
		security: true,
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.userPseudonym]: 'Pseudonymous',
			[A.authnChange]: 'Operational'
		}
	},
	[E.authnSecondFactorChange]: {
		severity: 'WARN',
		body: 'A member turned two-factor authentication on or off, or replaced it. The recovery codes it had stopped working.',
		flood: false,
		security: true,
		attributes: { [A.userPseudonym]: 'Pseudonymous', [A.authnChange]: 'Operational' }
	},
	[E.authnEmailChange]: {
		severity: 'WARN',
		body: 'A member changed the address of their account. The field says whether the new one was confirmed with a code.',
		flood: false,
		security: true,
		attributes: { [A.userPseudonym]: 'Pseudonymous', [A.authnChange]: 'Operational' }
	},
	[E.authnTokenCreated]: {
		severity: 'INFO',
		body: 'A member created an access token for the API.',
		flood: false,
		security: true,
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.userPseudonym]: 'Pseudonymous',
			[A.tokenId]: 'Operational'
		}
	},
	[E.authnTokenRevoked]: {
		severity: 'INFO',
		body: 'Access tokens of an account were revoked. The fields say how many and by what.',
		flood: false,
		security: true,
		attributes: {
			[A.userPseudonym]: 'Pseudonymous',
			[A.tokenRevokedBy]: 'Operational',
			[A.tokenCount]: 'Operational',
			[A.tokenId]: 'Operational'
		}
	},
	[E.authnResetOnServer]: {
		severity: 'WARN',
		body: 'An account was given a temporary password by the command run on the server, which also ended its sessions and access tokens.',
		flood: false,
		// Like an administrator's reset, `authz_admin`: BP_SECURITY_LOG=off keeps it.
		security: false,
		attributes: { [A.userPseudonym]: 'Pseudonymous', [A.authnResetAt]: 'Operational' }
	},
	[E.authnFactorResetOnServer]: {
		severity: 'WARN',
		body: 'Two-factor authentication was turned off for an account by the command run on the server, which also ended its sessions and access tokens.',
		flood: false,
		// As the reset above.
		security: false,
		attributes: { [A.userPseudonym]: 'Pseudonymous', [A.authnFactorResetAt]: 'Operational' }
	},
	[E.authnResetLogFailed]: {
		severity: 'WARN',
		body: 'The server could not read the resets made with a command run on it, so one may be missing here. It tries again every minute.',
		flood: false,
		security: false,
		attributes: { [A.errorType]: 'Operational', [A.errorCode]: 'Operational' }
	},
	[E.authnTokenReuse]: {
		severity: 'WARN',
		body: 'A revoked access token was presented to the API and refused: a script still holds it, or somebody else does.',
		flood: true,
		security: true,
		floodBy: [A.userPseudonym, A.tokenId],
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.clientSubnetPseudonym]: 'Pseudonymous',
			[A.clientSubnetPrefixLength]: 'Operational',
			[A.userPseudonym]: 'Pseudonymous',
			[A.tokenId]: 'Operational'
		}
	},
	[E.authnTokenUsed]: {
		severity: 'INFO',
		body: 'An access token was used on the API. Written with its recorded last use, so at most once an hour per token.',
		flood: false,
		security: true,
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.userPseudonym]: 'Pseudonymous',
			[A.tokenId]: 'Operational',
			[A.apiClient]: 'Operational'
		}
	},
	[E.authnTokenRefused]: {
		severity: 'WARN',
		body: 'An access token was presented to the API and refused. The reason says why.',
		flood: true,
		security: true,
		floodBy: [A.authnReason, A.userPseudonym, A.tokenId],
		attributes: {
			[A.clientPseudonym]: 'Pseudonymous',
			[A.clientSubnetPseudonym]: 'Pseudonymous',
			[A.clientSubnetPrefixLength]: 'Operational',
			[A.userPseudonym]: 'Pseudonymous',
			[A.authnReason]: 'Operational',
			[A.tokenId]: 'Operational'
		}
	},
	[E.cryptDecryptFail]: {
		severity: 'WARN',
		body: 'A code was checked against a stored two-factor secret that does not decrypt: TOTP_ENCRYPTION_KEY is not the key it was stored with. Put the old key back, or have the account turn two-factor off with a recovery code and set it up again (docs/operations.md, « The encryption key »).',
		flood: false,
		security: true,
		attributes: { [A.userPseudonym]: 'Pseudonymous', [A.cryptPurpose]: 'Operational' }
	},
	[E.sessionInvalid]: {
		severity: 'INFO',
		body: 'A request carried a session cookie that no longer works. The reason says why it stopped.',
		flood: true,
		security: true,
		floodBy: [A.sessionReason, A.userPseudonym],
		attributes: { [A.userPseudonym]: 'Pseudonymous', [A.sessionReason]: 'Operational' }
	},
	[E.sessionsRevoked]: {
		severity: 'INFO',
		body: 'A member ended other sessions of their account: one, all of them, or with a change to how the account signs in. The count says how many.',
		flood: false,
		security: true,
		attributes: { [A.userPseudonym]: 'Pseudonymous', [A.sessionCount]: 'Operational' }
	},
	[E.sessionSettingsApplied]: {
		severity: 'INFO',
		body: 'The startup step brought the stored sessions within the session settings in force. The count says how many it shortened.',
		flood: false,
		security: false,
		attributes: { [A.sessionShortened]: 'Operational' }
	},
	// A member, like a visitor, can repeat a refused reference cheaply, so it is summarised, and
	// split by reason, kind and account so that one loop cannot summarise away another (L4a).
	[E.authzFail]: {
		severity: 'WARN',
		body: "An authorization was refused: a reference a signed-in person sent found nothing under their account (missing, another account's, or their own in a state the action refuses, the three merged on purpose as the answer merges them), a member asked for an admin-only page, or an access token lacks the scope of the route it called.",
		flood: true,
		security: true,
		floodBy: [A.authzReason, A.authzReference, A.userPseudonym, A.tokenId],
		attributes: {
			[A.userPseudonym]: 'Pseudonymous',
			[A.authzReason]: 'Operational',
			[A.authzReference]: 'Operational',
			[A.tokenId]: 'Operational'
		}
	},
	// Anyone can send one while the API or assistants are off, so it is summarised.
	[E.apiRefused]: {
		severity: 'WARN',
		body: 'A setting turned an API request away: the API or AI assistants are off, or may only read. The account and the token are named once the token was checked.',
		flood: true,
		security: true,
		floodBy: [A.apiReason, A.userPseudonym, A.tokenId],
		attributes: {
			[A.apiReason]: 'Operational',
			[A.userPseudonym]: 'Pseudonymous',
			[A.tokenId]: 'Operational'
		}
	},
	// WARN and not a security event, like budgetpilot.ai.inference_halted: a privileged action's
	// record, which no setting drops.
	[E.authzAdmin]: {
		severity: 'WARN',
		body: 'An admin action was carried out. The action says which; the target names the account it acted on, where there is one.',
		flood: false,
		security: false,
		attributes: {
			[A.userPseudonym]: 'Pseudonymous',
			[A.adminAction]: 'Operational',
			[A.targetUserPseudonym]: 'Pseudonymous'
		}
	},
	// A control-bypass event (L4b) with no actor: the party a refused redirect implicates is the
	// upstream that sent it, not the member whose request reached it.
	[E.redirectRefused]: {
		severity: 'WARN',
		body: 'An outbound request was answered with a redirect the guard refused to follow. The reason says why; the upstream says which service sent it.',
		flood: true,
		security: true,
		floodBy: [A.redirectReason, A.redirectUpstream],
		attributes: { [A.redirectReason]: 'Operational', [A.redirectUpstream]: 'Operational' }
	},
	// At most one an hour by construction (`requestReferenceRefresh`), so no flood control.
	[E.ratesFetch]: {
		severity: 'INFO',
		body: 'The app asked the ECB for its euro reference rates. The outcome says how it ended; refused counts rows dropped as malformed, skipped counts codes no member can hold.',
		flood: false,
		security: false,
		attributes: {
			[A.ratesFile]: 'Operational',
			[A.ratesOutcome]: 'Operational',
			[A.ratesStored]: 'Operational',
			[A.ratesRefused]: 'Operational',
			[A.ratesSkipped]: 'Operational'
		}
	},
	// At most one an hour by construction (`startPriceReading`), so no flood control.
	[E.pricesFetch]: {
		severity: 'INFO',
		body: 'The app asked the price source for the investment positions that were due. The outcome says how the run ended; refused counts the codes whose answer had no usable price.',
		flood: false,
		security: false,
		attributes: {
			[A.pricesSource]: 'Operational',
			[A.pricesOutcome]: 'Operational',
			[A.pricesTaken]: 'Operational',
			[A.pricesRefused]: 'Operational'
		}
	},
	// A question the model did no work on is not charged, so the hourly quota does not bound the lines.
	[E.assistantQuestion]: {
		severity: 'INFO',
		body: 'The assistant was asked a question. The line says how it ended, which tools ran and what it cost the model, never the question, a figure or the answer.',
		flood: true,
		floodBy: [A.assistantOutcome],
		security: false,
		attributes: {
			[A.assistantOutcome]: 'Operational',
			[A.assistantFailure]: 'Operational',
			[A.assistantProvider]: 'Operational',
			[A.assistantModel]: 'Operational',
			[A.assistantGenerations]: 'Operational',
			[A.assistantTools]: 'Operational',
			[A.assistantPromptTokens]: 'Operational',
			[A.assistantOutputTokens]: 'Operational'
		}
	},
	// Summarised: a full or unmounted disk fails every upload the same way.
	[E.receiptStorageFailed]: {
		severity: 'ERROR',
		body: 'A receipt file could not be written to, or removed from, the receipts directory. A removal stays queued and is tried again after the next deletion, at the next start and every hour.',
		flood: true,
		security: false,
		floodBy: [A.receiptOperation],
		attributes: { ...ERROR_LEVELS, [A.receiptOperation]: 'Operational' }
	},
	[E.alertPush]: {
		severity: 'INFO',
		body: 'The app sent a message to the push service a member chose, or to the one of their browser. The outcome says how it ended; the line never says whose, where to or what.',
		flood: false,
		security: false,
		attributes: { [A.alertPushService]: 'Operational', [A.alertPushOutcome]: 'Operational' }
	},
	[E.mailSend]: {
		severity: 'INFO',
		body: "The app handed a mail to the operator's mail server, or could not. The outcome says how it ended; the line never says to whom, or what.",
		flood: false,
		security: false,
		attributes: {
			[A.mailPurpose]: 'Operational',
			[A.mailOutcome]: 'Operational',
			[A.mailReply]: 'Operational'
		}
	},
	// An audit record, like authz_admin: not a security event, so BP_SECURITY_LOG=off keeps it.
	// Summarised because one-row deletes repeat at will (rev 3), keyed by every field that tells two
	// kinds apart, so a burst of one cannot hide a line of another.
	[E.sensitiveDelete]: {
		severity: 'WARN',
		body: 'A member or an admin deleted stored data. The scope says what went and a count only qualifies it: 0 beside the account scope still means every record went.',
		flood: true,
		security: false,
		floodBy: [
			A.dataOperation,
			A.dataScope,
			A.dataTransactionsDeleted,
			A.dataTransactionsRestored,
			A.dataRecordsDeleted,
			A.userPseudonym,
			A.targetUserPseudonym,
			A.tokenId,
			A.apiClient
		],
		attributes: {
			[A.userPseudonym]: 'Pseudonymous',
			[A.dataOperation]: 'Operational',
			[A.dataScope]: 'Operational',
			[A.dataTransactionsDeleted]: 'Operational',
			[A.dataTransactionsRestored]: 'Operational',
			[A.dataRecordsDeleted]: 'Operational',
			[A.targetUserPseudonym]: 'Pseudonymous',
			[A.tokenId]: 'Operational',
			[A.apiClient]: 'Operational'
		}
	},
	// #1087. Records like `sensitive_delete`, so `BP_SECURITY_LOG=off` keeps them; the bucket is in the
	// key so that a sync writing nothing cannot summarise away one that wrote rows.
	[E.sensitiveCreate]: {
		severity: 'WARN',
		body: 'A member or a bank sync created stored data, or ran a request that can. The operation says which, and an import or a sync carries how many transactions it created.',
		flood: true,
		security: false,
		floodBy: [A.dataOperation, A.dataTransactionsCreated, A.userPseudonym, A.tokenId, A.apiClient],
		attributes: {
			[A.userPseudonym]: 'Pseudonymous',
			[A.dataOperation]: 'Operational',
			[A.dataScope]: 'Operational',
			[A.dataTransactionsCreated]: 'Operational',
			[A.tokenId]: 'Operational',
			[A.apiClient]: 'Operational'
		}
	},
	[E.sensitiveUpdate]: {
		severity: 'WARN',
		body: 'A member changed stored data in place. The operation says which change.',
		flood: true,
		security: false,
		floodBy: [A.dataOperation, A.userPseudonym, A.tokenId, A.apiClient],
		attributes: {
			[A.userPseudonym]: 'Pseudonymous',
			[A.dataOperation]: 'Operational',
			[A.dataScope]: 'Operational',
			[A.tokenId]: 'Operational',
			[A.apiClient]: 'Operational'
		}
	},
	// The bucket is in the key (contradiction pass F2): twenty empty exports must not summarise away
	// the full one that follows them in the same minute.
	[E.sensitiveRead]: {
		severity: 'WARN',
		body: 'A member exported data. The export says which file, the scope says what it holds, and the counts how many transactions, and receipts if any, it carried.',
		flood: true,
		security: false,
		floodBy: [A.dataExport, A.dataTransactionsExported, A.dataReceiptsExported, A.userPseudonym],
		attributes: {
			[A.userPseudonym]: 'Pseudonymous',
			[A.dataExport]: 'Operational',
			[A.dataScope]: 'Operational',
			[A.dataTransactionsExported]: 'Operational',
			[A.dataReceiptsExported]: 'Operational'
		}
	},
	// A control-bypass event (owner ruling 2026-10-27): only an uploaded backup's refusals, never a
	// form field's.
	[E.inputValidationFail]: {
		severity: 'WARN',
		body: 'A backup file uploaded for restore was refused, and nothing in the account changed. The reason says which check refused it.',
		flood: true,
		security: true,
		floodBy: [A.restoreReason, A.userPseudonym],
		attributes: { [A.userPseudonym]: 'Pseudonymous', [A.restoreReason]: 'Operational' }
	},
	[E.backfillStarted]: {
		severity: 'INFO',
		body: 'A one-time boot backfill started.',
		flood: false,
		security: false,
		attributes: { [A.backfillName]: 'Operational' }
	},
	[E.backfillProgress]: {
		severity: 'INFO',
		body: 'A one-time boot backfill is progressing.',
		flood: false,
		security: false,
		attributes: {
			[A.backfillName]: 'Operational',
			[A.backfillStage]: 'Operational',
			[A.backfillCount]: 'Operational',
			[A.backfillPending]: 'Operational'
		}
	},
	[E.backfillCompleted]: {
		severity: 'INFO',
		body: 'A one-time boot backfill completed.',
		flood: false,
		security: false,
		attributes: {
			[A.backfillName]: 'Operational',
			[A.backfillCount]: 'Operational',
			[A.backfillUnkeyed]: 'Operational',
			[A.backfillBatchesFiled]: 'Operational',
			[A.backfillUsers]: 'Operational',
			[A.backfillRowsMerged]: 'Operational',
			[A.backfillRepointed]: 'Operational'
		}
	},
	[E.backfillLockWait]: {
		severity: 'INFO',
		body: 'Waiting for another instance to finish a one-time backfill.',
		flood: false,
		security: false,
		attributes: { [A.backfillName]: 'Operational', [A.backfillWaitedSeconds]: 'Operational' }
	},
	[E.backfillMergesBlocked]: {
		severity: 'WARN',
		body: 'Some names now read as duplicates and were left untouched. Run scripts/normalize-names.mjs --dry-run to see which.',
		flood: false,
		security: false,
		attributes: {
			[A.backfillAccountGroups]: 'Operational',
			[A.backfillNetWorthGroups]: 'Operational'
		}
	},
	[E.netWorthLinksWithdrawn]: {
		severity: 'WARN',
		body: 'Net worth accounts fed by more than one synchronized bank account had their links withdrawn (#501). Set the one that should feed each line again in Settings.',
		flood: false,
		security: false,
		attributes: {
			[A.netWorthLinesContested]: 'Operational',
			[A.netWorthLinksWithdrawn]: 'Operational'
		}
	},
	[E.datesCheckFailed]: {
		severity: 'WARN',
		body: 'The check for rows dated before the storable range could not run; nothing was changed.',
		flood: false,
		security: false,
		attributes: {}
	},
	[E.datesOutsideStorableRange]: {
		severity: 'WARN',
		body: 'Rows carry a date before the storable range (#758). They can display in the wrong century and a backup holding them is refused on restore. Nothing was changed.',
		flood: false,
		security: false,
		attributes: {
			[A.datesTotal]: 'Operational',
			[A.datesCounts]: 'Operational',
			[A.datesFirstStorableYear]: 'Operational'
		}
	},
	[E.databaseOverprivileged]: {
		severity: 'WARN',
		body: 'The app connects to PostgreSQL with more privilege than it uses, including rights that run programs on the database host. docs/database-providers.md, "The app\'s database account", says how to reduce it.',
		flood: false,
		security: false,
		attributes: {
			[A.databaseOwnsDatabase]: 'Operational',
			[A.databaseBootstrapRole]: 'Operational'
		}
	},
	[E.bankBalanceFetchFailed]: {
		severity: 'WARN',
		body: 'A bank balance fetch failed; the transactions of the same sync are kept.',
		flood: false,
		security: false,
		attributes: {
			[A.bankConnectionId]: 'Operational',
			[A.errorType]: 'Operational',
			[A.httpStatus]: 'Operational',
			[A.bankProviderCode]: 'Operational'
		}
	},
	[E.bankConsentWithdrawalFailed]: {
		severity: 'WARN',
		body: 'The provider did not confirm the withdrawal of the consent behind a bank connection deleted here.',
		flood: false,
		security: false,
		attributes: {
			[A.bankConnectionId]: 'Operational',
			[A.errorType]: 'Operational',
			[A.httpStatus]: 'Operational',
			[A.bankProviderCode]: 'Operational'
		}
	},
	[E.rulesCatalogEntrySkipped]: {
		severity: 'WARN',
		body: 'A shipped default rule was skipped while loading the catalogue.',
		flood: false,
		security: false,
		attributes: {
			[A.rulesReason]: 'Operational',
			[A.rulesSource]: 'Operational',
			[A.rulesKey]: 'Operational'
		}
	},
	[E.importWriteFailed]: {
		severity: 'ERROR',
		body: 'An import write step failed.',
		flood: false,
		security: false,
		attributes: {
			...ERROR_LEVELS,
			[A.importStage]: 'Operational',
			[A.importLandedRows]: 'Operational',
			[A.causeType]: 'Operational',
			[A.causeCode]: 'Operational'
		}
	},
	[E.importAccountNotRemembered]: {
		severity: 'WARN',
		body: 'An answered import account could not be remembered; the import itself went through.',
		flood: true,
		security: false,
		attributes: {}
	},
	[E.transactionsCountsUnavailable]: {
		severity: 'WARN',
		body: 'Filter counts on the transactions page could not be computed; the page renders without them.',
		flood: true,
		security: false,
		attributes: { [A.countsKind]: 'Operational', [A.errorType]: 'Operational' }
	},
	[E.bootLegacyDatabaseAdopted]: {
		severity: 'WARN',
		body: "Using /data/dev.db, where this install's database already is. Nothing was moved. To adopt /data/budgetpilot.db, stop the container and rename the file and its -wal and -shm siblings; to keep the old name, set DATABASE_URL=file:/data/dev.db.",
		flood: false,
		security: false,
		attributes: {}
	},
	[E.bootEmptyDatabaseRemoved]: {
		severity: 'WARN',
		body: 'Removed an empty /data/budgetpilot.db beside /data/dev.db. It held no data: a command run in the container while this install used the old name had created it. Your data is in /data/dev.db.',
		flood: false,
		security: false,
		attributes: {}
	},
	[E.bootTwoDatabases]: {
		severity: 'WARN',
		body: 'Both /data/budgetpilot.db and /data/dev.db hold a database. Using /data/budgetpilot.db. If your history is in /data/dev.db, see « Two database files » in the operations guide; this line repeats at every start until one of the two is renamed.',
		flood: false,
		security: false,
		attributes: { [A.bootDatabaseBytes]: 'Operational', [A.bootLegacyDatabaseBytes]: 'Operational' }
	},
	[E.bootDataDirReadOnly]: {
		severity: 'FATAL',
		body: 'The SQLite directory is on a read-only filesystem. The container runs with a read-only root by design and the directory must be a mounted volume: in Compose the budgetpilot_data:/data volume, with docker run -v budgetpilot_data:/data. DATABASE_URL must point inside /data.',
		flood: false,
		security: false,
		attributes: { [A.bootDirectory]: 'Operational' }
	},
	[E.bootDataDirNotWritable]: {
		severity: 'FATAL',
		body: 'The SQLite directory is not writable by this uid. After an upgrade from an image older than the distroless one, the volume is still owned by the old uid: with the container stopped, find the volume with docker volume ls, then docker run --rm -v <that name>:/data busybox chown -R 65532:65532 /data.',
		flood: false,
		security: false,
		attributes: { [A.bootDirectory]: 'Operational', [A.bootUid]: 'Operational' }
	},
	[E.bootDataDirUnusable]: {
		severity: 'FATAL',
		body: 'The SQLite directory could not be written, so the app cannot start.',
		flood: false,
		security: false,
		attributes: {
			[A.bootDirectory]: 'Operational',
			[A.bootUid]: 'Operational',
			[A.errorCode]: 'Operational'
		}
	},
	[E.bootUpdateCopied]: {
		severity: 'INFO',
		body: 'Copied the database before this update changes it. To go back to the previous version, restore this copy: see « Rolling back a bad release » in the operations guide.',
		flood: false,
		security: false,
		attributes: { [A.bootUpdateCopy]: 'Operational', [A.bootUpdateCopyBytes]: 'Operational' }
	},
	[E.bootUpdateCopyKept]: {
		severity: 'WARN',
		body: 'An earlier start began this update and did not finish it. The copy made before it is kept, not replaced: it is the way back to the previous version, as it was at the time in this line.',
		flood: false,
		security: false,
		attributes: { [A.bootUpdateCopy]: 'Operational', [A.bootUpdateCopyMadeAt]: 'Operational' }
	},
	[E.bootUpdateNotCopied]: {
		severity: 'WARN',
		body: 'This update changes the database, and the app has made no copy of it. The only way back to the previous version is a backup made before the update.',
		flood: false,
		security: false,
		attributes: {}
	},
	[E.bootUpdateCopyFailed]: {
		severity: 'FATAL',
		body: 'The database could not be copied, so the app refuses to start rather than update it with no way back. This start changed nothing in the database. The disk needs free space of twice the size of the database, the previous copy counted as free: free some and start again, or make a backup yourself and set BP_UPDATE_COPY=off.',
		flood: false,
		security: false,
		attributes: {
			[A.bootDatabaseBytes]: 'Operational',
			[A.bootFreeBytes]: 'Operational',
			[A.errorCode]: 'Operational'
		}
	},
	[E.bootMigrateFailed]: {
		severity: 'FATAL',
		body: 'prisma migrate deploy failed, so the app refuses to start. Its own output is above this line.',
		flood: false,
		security: false,
		attributes: { [A.bootExitCode]: 'Operational' }
	},
	[E.bootSecretsRefused]: {
		severity: 'FATAL',
		body: 'A secret given as a file could not be used, so the app refuses to start. The message says which and why.',
		flood: false,
		security: false,
		attributes: { [A.errorOperatorMessage]: 'Operational' }
	},
	[E.updateCopyRemoved]: {
		severity: 'INFO',
		body: 'Deleted the copy of the database made before the last update.',
		flood: false,
		security: false,
		attributes: { [A.updateCopyRemovalReason]: 'Operational' }
	},
	[E.plannerStatsFailed]: {
		severity: 'WARN',
		body: 'SQLite could not count its rows again to choose the fastest way to read them. Nothing is lost, but pages may open slowly with a long history. It is tried again within the hour.',
		flood: false,
		security: false,
		attributes: { [A.errorType]: 'Operational', [A.errorCode]: 'Operational' }
	},
	[E.updateCopyRemoveFailed]: {
		severity: 'WARN',
		body: 'The copy of the database made before the last update could not be deleted, so it still holds what members have deleted since. Delete the file ending in .before-update beside the database.',
		flood: false,
		security: false,
		attributes: { [A.errorType]: 'Operational', [A.errorCode]: 'Operational' }
	},
	[E.logSuppressed]: {
		severity: 'WARN',
		body: 'Repeats of one event were summarised instead of written, so the log cannot be used to fill the disk.',
		flood: false,
		security: false,
		attributes: {
			[A.suppressedEvent]: 'Operational',
			[A.suppressedCount]: 'Operational',
			[A.suppressedWindowSeconds]: 'Operational',
			[A.suppressedStatus]: 'Operational',
			[A.suppressedRoute]: 'Operational',
			[A.suppressedErrorType]: 'Operational',
			[A.assistantOutcome]: 'Operational',
			[A.rateLimitKind]: 'Operational',
			[A.rateLimitCounter]: 'Operational',
			[A.authnReason]: 'Operational',
			[A.sessionReason]: 'Operational',
			[A.authzReason]: 'Operational',
			[A.authzReference]: 'Operational',
			[A.userPseudonym]: 'Pseudonymous',
			[A.redirectReason]: 'Operational',
			[A.redirectUpstream]: 'Operational',
			[A.dataOperation]: 'Operational',
			[A.dataScope]: 'Operational',
			[A.dataTransactionsDeleted]: 'Operational',
			[A.dataTransactionsRestored]: 'Operational',
			[A.dataRecordsDeleted]: 'Operational',
			[A.dataTransactionsCreated]: 'Operational',
			[A.tokenId]: 'Operational',
			[A.apiClient]: 'Operational',
			[A.apiReason]: 'Operational',
			[A.targetUserPseudonym]: 'Pseudonymous',
			[A.dataExport]: 'Operational',
			[A.dataTransactionsExported]: 'Operational',
			[A.dataReceiptsExported]: 'Operational',
			[A.restoreReason]: 'Operational',
			[A.receiptOperation]: 'Operational'
		}
	},
	[E.logLineTooLong]: {
		severity: 'WARN',
		body: 'A line exceeded the size a collector accepts, so its attributes were dropped.',
		flood: false,
		security: false,
		attributes: { [A.suppressedEvent]: 'Operational', [A.droppedBytes]: 'Operational' }
	},
	[E.logCheckpoint]: {
		severity: 'INFO',
		body: 'A signed checkpoint of the lines written since the previous one (BP_LOG_SEAL=on).',
		flood: false,
		security: false,
		attributes: { [A.logCheckpointNote]: 'Operational' }
	},
	[E.logSealStarted]: {
		severity: 'INFO',
		body: 'Log sealing started for this process, with this key, after this checkpoint of the previous start.',
		flood: false,
		security: false,
		attributes: {
			[A.logSealKeyId]: 'Operational',
			[A.logSealHost]: 'Operational',
			[A.logSealPreviousOrigin]: 'Operational',
			[A.logSealPreviousSize]: 'Operational',
			[A.logSealPreviousRoot]: 'Operational',
			[A.logSealVolumePreviousOrigin]: 'Operational',
			[A.logSealVolumePreviousSize]: 'Operational',
			[A.logSealVolumePreviousRoot]: 'Operational'
		}
	},
	[E.logSealUnavailable]: {
		severity: 'WARN',
		body: 'BP_LOG_SEAL is on but the seal key cannot be used, so this start writes every line unsealed.',
		flood: false,
		security: false,
		attributes: { [A.logSealReason]: 'Operational', [A.errorCode]: 'Operational' }
	},
	[E.consoleOutput]: {
		severity: 'WARN',
		body: 'A dependency wrote to the console. The text is what it printed, capped and escaped.',
		flood: true,
		security: false,
		attributes: { [A.consoleMethod]: 'Operational', [A.consoleText]: 'Not classified' }
	}
};
