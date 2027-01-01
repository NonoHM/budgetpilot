import { rescaleMinorUnits, type Denomination } from '$lib/domain/money';
import { denominationOf } from '$lib/domain/currencies';
import { sortSyncedRowsByCurrency, type OtherCurrencyRows } from '$lib/domain/syncedCurrency';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { utcDay } from '$lib/server/money/conversion';
import { createHash } from 'node:crypto';
import { prisma } from '$lib/server/db';
import { decryptSecret, encryptSecret } from '$lib/server/crypto';
import { getBankSyncRedirectUrl, isBankSyncEnabled } from '$lib/server/banking/config';
import { getBankConnector } from '$lib/server/banking/connectors/registry';
import { EnableBankingApiError } from '$lib/server/banking/enablebanking/http';
import { bankFailureFields } from '$lib/server/banking/failures';
import {
	createImportBatch,
	ImportWriteError,
	persistImportedTransactions,
	resolveImportBucketAccount
} from '$lib/server/import/persist';
import { recordSyncedBalance } from '$lib/server/net-worth/service';
import { log } from '$lib/server/logging';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { SETTINGS } from '$lib/server/env/settings';
import { EVENT } from '$lib/server/logging/names';
import type { TransactionSource } from '$lib/domain/transaction';
import type { TransactionClient } from '$lib/server/database/types';
import type {
	BankAspsp,
	BankConnector,
	BankConnectorAccount,
	ConnectionContext,
	FetchedAccountBalance
} from '$lib/server/banking/connectors/types';
import {
	adoptStableIds,
	findInSession,
	namesAnotherAccount,
	needsStableIds,
	storedIdFor
} from './accountIdentity';
import { heldConsents, withdrawConsents } from './consent';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveCreate, logSensitiveUpdate } from '$lib/server/logging/data';

/**
 * Bank-sync orchestration: the ONLY layer that persists BankConnection /
 * BankAuthorizationRequest rows and bridges connectors to the shared import
 * persistence (persist.ts — never re-inlined here, per the architecture posture).
 *
 * Security invariants honored here (contract in connectors/types.ts):
 * - every entry point takes an explicit userId from requireUser, never client input;
 * - the anti-CSRF state is server-persisted, bound to the initiating user, single-use
 *   (consumed transactionally) and TTL'd; stored hashed (lookup) + encrypted at rest
 *   (so the connector's constant-time compare runs against the genuine stored value);
 * - redirectUrl is validated against BANK_SYNC_REDIRECT_ALLOWED_ORIGINS server-side
 *   (getBankSyncRedirectUrl), never trusted from provider-side registration alone;
 * - the bank (ASPSP) is validated against the provider-supplied list, never free-text;
 * - a sync reads only the accounts of its connection's own consent
 *   (accountsToRead): a stored providerAccountId is a claim, a restore writes it;
 * - callback params (code/state) are never logged and never interpolated into errors;
 * - lastSyncError only ever stores a sanitized machine summary (HTTP status + provider
 *   code), never a raw provider message/body, and is never returned to callers.
 */

/** TTL of a pending consent flow — bank-side SCA can be slow, but the state must not live long. */
const AUTH_REQUEST_TTL_MS = 30 * 60 * 1000;
/** Unattended-call budget: ~4 syncs/day (PSD2 posture), bypassable when the user explicitly asks. */
const SYNC_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** First sync backfill window; later syncs re-fetch a small overlap (dedup absorbs it). */
const FIRST_SYNC_LOOKBACK_DAYS = SETTINGS.BANK_SYNC_FIRST_LOOKBACK_DAYS.default;
const RESYNC_OVERLAP_DAYS = 7;

/**
 * First-sync backfill window in days. BANK_SYNC_FIRST_LOOKBACK_DAYS overrides the
 * 90-day default (bounded 1..3650) — meant for sandbox/dev datasets frozen in the past
 * (Enable Banking's Mock ASPSP serves 2020-2021 bookings), or LOWERED for a bank that
 * serves less history than the default. It is the window of every sync that has no
 * complete sync to start from (a first sync, a sync after one that did not complete,
 * after a renewal that added an account, after a restore without a cursor), and the
 * longest window any sync asks for. A bank refusing it gets one retry with the default
 * window (`fetchWithinBankHistory`); a bank refusing that too is reported as
 * `window_refused`, which names this setting. It never touches the 6h unattended-call
 * throttle, so the PSD2 budget is unaffected.
 */
function getFirstSyncLookbackDays(env: NodeJS.ProcessEnv): number {
	// Refused rather than replaced by the default (#754): `30days` used to read as 30 and `1e3` as 1.
	// `assertBankSyncLookbackConfigured` refuses the same values at boot.
	return readIntegerSetting('BANK_SYNC_FIRST_LOOKBACK_DAYS', env);
}
const LAST_SYNC_ERROR_MAX_LENGTH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The window a sync asks the bank for, and the only place it is decided.
 *
 * It reads the fetch CURSOR, `lastCompleteSyncAt`, and cannot read anything else: `lastSyncAt` is
 * not a parameter, so no caller can hand it in. Before #763 the window started from `lastSyncAt`,
 * which the throttle claim writes BEFORE anything is fetched and the error path writes after a
 * failure. A first sync that failed partway therefore moved the next window to the failed attempt
 * minus the overlap, and the rest of its lookback was never fetched. Measured with the mock
 * connector against a real engine: all three savings rows of a 90-day first sync missing after
 * the next successful sync (`failedSyncNeverSkipsDays.db-smoke.ts`).
 *
 * With no complete sync on record, the whole first-sync lookback. Otherwise the last complete
 * sync minus the overlap, which re-covers anything booked late and is absorbed by deduplication.
 *
 * THE LOOKBACK COUNTS TODAY: N days is today and the N - 1 days before it, the way a bank that
 * caps history at N days counts them. `today - N` would be an N + 1 day span, which such a bank
 * refuses outright (Enable Banking answers 422 WRONG_TRANSACTIONS_PERIOD, reported against a
 * 90-day default in securo-finance/securo#655; Actual Budget subtracts 89 for the same reason).
 * The day matters more since #763: a refused first sync no longer moves the cursor, so a window
 * the bank will never accept would be asked for again on every sync.
 *
 * TWO BOUNDS, for the same reason: a cursor never widens the window past what a first sync asks
 * for, and a cursor after now is not trusted. Without the first, a cursor older than the lookback
 * (a consent renewed late, a restore, a sync failing for weeks) asks the bank for more history than
 * it serves, is refused, and stays refused, since a refusal does not move the cursor. Without the
 * second, a cursor in the future (clock skew, a restored row) gives `from` after `to`. Both fall
 * back to the first-sync window, which is the widest a bank capping at the lookback accepts.
 *
 * Computed in UTC calendar days, like every date the connector sends.
 */
function syncFetchRange(
	lastCompleteSyncAt: Date | null,
	currentTime: Date,
	env: NodeJS.ProcessEnv
): { from: string; to: string } {
	const to = toIsoDate(currentTime);
	const lookbackFrom = toIsoDate(
		new Date(currentTime.getTime() - (getFirstSyncLookbackDays(env) - 1) * DAY_MS)
	);
	const cursor =
		lastCompleteSyncAt && lastCompleteSyncAt.getTime() <= currentTime.getTime()
			? lastCompleteSyncAt
			: null;
	if (!cursor) return { from: lookbackFrom, to };
	const cursorFrom = toIsoDate(new Date(cursor.getTime() - RESYNC_OVERLAP_DAYS * DAY_MS));
	// ISO calendar dates compare correctly as strings.
	return { from: cursorFrom > lookbackFrom ? cursorFrom : lookbackFrom, to };
}

/**
 * Moves the cursor back so that the next sync reads `day` again (#1870), and never forward. No sync
 * starts here: the interval between two of them holds.
 */
export async function readAgainFrom(
	tx: TransactionClient,
	userId: string,
	connectionId: string,
	day: Date
): Promise<void> {
	const lastCompleteSyncAt = new Date(day.getTime() + RESYNC_OVERLAP_DAYS * DAY_MS);
	await tx.bankConnection.updateMany({
		where: { id: connectionId, userId, lastCompleteSyncAt: { gt: lastCompleteSyncAt } },
		data: { lastCompleteSyncAt }
	});
}

export type BankSyncErrorCode =
	| 'disabled'
	| 'redirect_not_allowed'
	| 'unknown_provider'
	| 'unknown_bank'
	| 'invalid_state'
	| 'authorization_failed'
	| 'not_found';

/** Typed failure with a machine code only — routes map codes to i18n messages. */
export class BankSyncError extends Error {
	constructor(public readonly code: BankSyncErrorCode) {
		super(`Bank sync error: ${code}`);
		this.name = 'BankSyncError';
	}
}

export interface BankSyncOptions {
	env?: NodeJS.ProcessEnv;
	now?: () => Date;
	/** Injectable for tests; defaults to the real connector registry. */
	getConnector?: (provider: string) => BankConnector | null;
}

function resolveOptions(options: BankSyncOptions) {
	const env = options.env ?? process.env;
	return {
		env,
		now: options.now ?? (() => new Date()),
		// Thread the resolved env into the default registry so a connector never silently
		// falls back to a different env than the one this call was configured with.
		getConnector:
			options.getConnector ?? ((provider: string) => getBankConnector(provider, { env }))
	};
}

function requireConnector(
	getConnector: (provider: string) => BankConnector | null,
	provider: string
): BankConnector {
	const connector = getConnector(provider);
	if (!connector) throw new BankSyncError('unknown_provider');
	return connector;
}

function hashState(state: string): string {
	return createHash('sha256').update(state).digest('hex');
}

/**
 * Transaction/bucket source for a provider. The mock connector predates bank sync and
 * emits 'mock_connector' (already in the TransactionSource union) — keep it aligned.
 */
function resolveTransactionSource(provider: string): TransactionSource {
	return provider === 'mock' ? 'mock_connector' : (provider as TransactionSource);
}

function toIsoDate(date: Date): string {
	return date.toISOString().slice(0, 10);
}

/** Provider-supplied bank list for the connect form — never used as free text. */
export async function listBankAspsps(
	provider: string,
	country: string,
	options: BankSyncOptions = {}
): Promise<BankAspsp[]> {
	const { env, getConnector } = resolveOptions(options);
	if (!isBankSyncEnabled(env)) throw new BankSyncError('disabled');
	const connector = requireConnector(getConnector, provider);
	if (!connector.listBanks) return [];
	return await connector.listBanks(country);
}

export interface StartBankAuthorizationInput {
	userId: string;
	provider: string;
	aspspName: string;
	aspspCountry: string;
	/** Origin of the incoming request — validated against the redirect allowlist. */
	origin: string;
	/**
	 * Renewal mode: re-consent an EXISTING connection (renew/reconnect actions). The
	 * bank is taken from the stored connection — client-supplied aspsp fields are
	 * ignored — and the callback updates that connection instead of creating one.
	 */
	renewConnectionId?: string;
}

export async function startBankAuthorization(
	input: StartBankAuthorizationInput,
	options: BankSyncOptions = {}
): Promise<{ authorizationUrl: string }> {
	const { env, now, getConnector } = resolveOptions(options);
	if (!isBankSyncEnabled(env)) throw new BankSyncError('disabled');

	const redirectUrl = getBankSyncRedirectUrl(input.origin, env);
	if (!redirectUrl) throw new BankSyncError('redirect_not_allowed');

	const connector = requireConnector(getConnector, input.provider);

	// Renewal: the target must be this user's connection on this provider, and the bank
	// comes from the stored record — never from client input.
	let aspspName = input.aspspName;
	let aspspCountry = input.aspspCountry;
	if (input.renewConnectionId) {
		const existing = await prisma.bankConnection.findFirst({
			where: { id: input.renewConnectionId, userId: input.userId, provider: input.provider },
			select: {
				id: true,
				aspspName: true,
				aspspCountry: true,
				providerSessionId: true,
				credentialsEncrypted: true,
				consentExpiresAt: true,
				accounts: { select: { providerAccountId: true } }
			}
		});
		if (!existing?.aspspName || !existing.aspspCountry) {
			logReferenceRefused(input.userId, 'bank_connection');
			throw new BankSyncError('not_found');
		}
		aspspName = existing.aspspName;
		aspspCountry = existing.aspspCountry;
		if (needsStableIds(existing.accounts)) {
			// The last chance to ask the session being replaced which account each old id is (#1996).
			// A session that no longer answers stops no renewal: the next sync refuses what it cannot
			// match, and stores nothing twice.
			const session = await connector.listAccounts(existing).catch(() => []);
			await adoptStableIds(input.userId, existing.id, session);
		}
	}

	// The picked bank must exist in the provider's own list (exact name + country match).
	let aspsp: BankAspsp | undefined;
	if (connector.listBanks) {
		const banks = await connector.listBanks(aspspCountry);
		aspsp = banks.find((bank) => bank.name === aspspName && bank.country === aspspCountry);
		if (!aspsp) throw new BankSyncError('unknown_bank');
	}

	const pending = await connector.createConnection({ redirectUrl, aspsp });

	const currentTime = now();
	// Opportunistic cleanup of this user's dead flows — keeps the table from accumulating.
	await prisma.bankAuthorizationRequest.deleteMany({
		where: { userId: input.userId, expiresAt: { lt: currentTime } }
	});
	await prisma.bankAuthorizationRequest.create({
		data: {
			userId: input.userId,
			provider: input.provider,
			stateHash: hashState(pending.state),
			stateEncrypted: encryptSecret(pending.state),
			aspspName,
			aspspCountry,
			renewsConnectionId: input.renewConnectionId ?? null,
			expiresAt: new Date(currentTime.getTime() + AUTH_REQUEST_TTL_MS)
		}
	});

	return { authorizationUrl: pending.authorizationUrl };
}

export interface CompleteBankAuthorizationInput {
	userId: string;
	/** Raw callback query params (code/state) — SECRET material, never logged. */
	params: Record<string, string>;
}

export async function completeBankAuthorization(
	input: CompleteBankAuthorizationInput,
	options: BankSyncOptions = {}
): Promise<{ connectionId: string; accountCount: number }> {
	const { env, now, getConnector } = resolveOptions(options);
	if (!isBankSyncEnabled(env)) throw new BankSyncError('disabled');

	const state = input.params.state;
	if (!state) throw new BankSyncError('invalid_state');

	const request = await prisma.bankAuthorizationRequest.findUnique({
		where: { stateHash: hashState(state) }
	});
	// Bound to the initiating user: a state issued for another account is invalid here. A missing
	// state and another user's are one line with the same attributes (#830: the owner compared after
	// the fetch, never told apart); an expired or consumed state of the caller's own, below, is not
	// an authorization failure and writes none (L4a).
	if (!request || request.userId !== input.userId) {
		logReferenceRefused(input.userId, 'bank_authorization');
		throw new BankSyncError('invalid_state');
	}

	const currentTime = now();
	if (request.expiresAt.getTime() <= currentTime.getTime()) {
		throw new BankSyncError('invalid_state');
	}

	// Single-use: the guarded update consumes the row exactly once, even under a
	// concurrent replay of the same callback.
	const consumed = await prisma.bankAuthorizationRequest.updateMany({
		where: { id: request.id, consumedAt: null },
		data: { consumedAt: currentTime }
	});
	if (consumed.count !== 1) throw new BankSyncError('invalid_state');

	const connector = requireConnector(getConnector, request.provider);

	let established;
	try {
		established = await connector.completeAuthorization({
			params: input.params,
			expectedState: decryptSecret(request.stateEncrypted)
		});
	} catch {
		// Never propagate the connector's error (params-adjacent context): machine code only.
		throw new BankSyncError('authorization_failed');
	}

	let connectionId: string | null = null;
	if (request.renewsConnectionId) {
		// Renewal: refresh the existing connection in place. lastSyncAt and lastCompleteSyncAt
		// are kept (the throttle and the fetch cursor stay honest); stale error state is cleared.
		const renewed = await prisma.bankConnection.updateMany({
			where: { id: request.renewsConnectionId, userId: input.userId, provider: request.provider },
			data: {
				providerSessionId: established.providerSessionId,
				credentialsEncrypted: established.credentialsEncrypted,
				status: 'active',
				consentExpiresAt: established.consentExpiresAt,
				lastSyncStatus: null,
				lastSyncError: null
			}
		});
		if (renewed.count === 1) {
			connectionId = request.renewsConnectionId;
			logSensitiveUpdate(input.userId, 'renew_bank_connection');
		}
		// Target deleted meanwhile: fall through to creation — the consent is not wasted.
	}
	if (!connectionId) {
		const connection = await prisma.bankConnection.create({
			data: {
				userId: input.userId,
				provider: request.provider,
				providerSessionId: established.providerSessionId,
				credentialsEncrypted: established.credentialsEncrypted,
				status: 'active',
				aspspName: request.aspspName,
				aspspCountry: request.aspspCountry,
				consentExpiresAt: established.consentExpiresAt
			},
			select: { id: true }
		});
		connectionId = connection.id;
		// Right after the write, so a bucket that fails below cannot leave a stored connection unlogged.
		logSensitiveCreate(input.userId, 'connect_bank');
	}

	const source = resolveTransactionSource(request.provider);
	const accounts = established.accounts ?? [];
	// Only a connection that existed before this consent has a cursor to protect. A new one starts
	// with none, so its first sync already asks for the whole lookback.
	const linkedBefore =
		request.renewsConnectionId === connectionId
			? await linkedBucketIds(input.userId, connectionId)
			: null;
	// An account still under the id of a session, when the new one lists that same id (#1996).
	if (linkedBefore) await adoptStableIds(input.userId, connectionId, accounts);
	let fallback: Denomination | undefined;
	for (const account of accounts) {
		// #695. The provider names a code, never an exponent. A code on the ISO 4217 table is the
		// bucket's currency at that table's exponent, which is the one every row in it is read at
		// (#1500); anything else is the member's base currency. Rows in another currency are then
		// listed at each sync (`sortSyncedRowsByCurrency`), never stored.
		const declared = account.currency ? denominationOf(account.currency) : null;
		const denomination = declared ?? (fallback ??= await totalsCurrency(input.userId));
		const cashAccountType = account.cashAccountType ?? null;
		const stableId = storedIdFor(account, accounts);
		// Under its session's id instead, the next sync finds two accounts for one and stops.
		const anothers = await namesAnotherAccount(input.userId, source, stableId, {
			currency: declared?.currency ?? null,
			cashAccountType
		});
		await resolveImportBucketAccount({
			userId: input.userId,
			name: account.name,
			source,
			denomination,
			bankConnectionId: connectionId,
			providerAccountId: anothers ? account.id : stableId,
			providerCashAccountType: cashAccountType
		});
	}

	// #769. The cursor is one per CONNECTION and vouches for the buckets the connection had when it
	// was written. A bucket this consent attached (created, or an orphan re-linked by
	// `resolveImportBucketAccount`) was fetched by none of those syncs, so the cursor would start
	// its first fetch at the overlap and its older history would never be asked for. Clearing it
	// makes the next sync ask for the whole lookback, bounded by `syncFetchRange`; the buckets that
	// were already there get rows they hold, which deduplication absorbs.
	if (linkedBefore) {
		const linkedAfter = await linkedBucketIds(input.userId, connectionId);
		if ([...linkedAfter].some((id) => !linkedBefore.has(id))) {
			await prisma.bankConnection.updateMany({
				where: { id: connectionId, userId: input.userId },
				data: { lastCompleteSyncAt: null }
			});
		}
	}

	return { connectionId, accountCount: accounts.length };
}

/** The buckets a connection feeds: the set `syncBankConnection` fetches for. */
async function linkedBucketIds(userId: string, connectionId: string): Promise<Set<string>> {
	const buckets = await prisma.account.findMany({
		where: { userId, bankConnectionId: connectionId, providerAccountId: { not: null } },
		select: { id: true }
	});
	return new Set(buckets.map((bucket) => bucket.id));
}

/** One bank-sync bucket's net worth link status, for the explicit-link UI on /imports/bank-connections. */
export interface BankConnectionAccountSummary {
	id: string;
	name: string;
	netWorthAccountId: string | null;
	netWorthAccountName: string | null;
	/** Feeds suggestNetWorthAccountType() at link time — never authoritative. */
	providerCashAccountType: string | null;
}

export interface BankConnectionSummary {
	id: string;
	provider: string;
	aspspName: string | null;
	status: 'active' | 'expired' | 'revoked' | 'error';
	consentExpiresAt: string | null;
	lastSyncAt: string | null;
	lastSyncStatus: string | null;
	/** When the 6h sync throttle reopens — lets the UI disable the button instead of 429ing. */
	syncAvailableAt: string | null;
	accountCount: number;
	accounts: BankConnectionAccountSummary[];
	createdAt: string;
}

/**
 * Client-safe view of a user's connections. providerSessionId, credentialsEncrypted
 * and lastSyncError deliberately never leave the server.
 */
export async function listUserBankConnections(userId: string): Promise<BankConnectionSummary[]> {
	const connections = await prisma.bankConnection.findMany({
		where: { userId },
		orderBy: { createdAt: 'desc' },
		select: {
			id: true,
			provider: true,
			aspspName: true,
			status: true,
			consentExpiresAt: true,
			lastSyncAt: true,
			lastSyncStatus: true,
			createdAt: true,
			accounts: {
				select: {
					id: true,
					name: true,
					netWorthAccountId: true,
					providerCashAccountType: true,
					netWorthAccount: { select: { name: true } }
				}
			}
		}
	});
	return connections.map((connection) => ({
		id: connection.id,
		provider: connection.provider,
		aspspName: connection.aspspName,
		status: connection.status,
		consentExpiresAt: connection.consentExpiresAt?.toISOString() ?? null,
		lastSyncAt: connection.lastSyncAt?.toISOString() ?? null,
		lastSyncStatus: connection.lastSyncStatus,
		syncAvailableAt: connection.lastSyncAt
			? new Date(connection.lastSyncAt.getTime() + SYNC_MIN_INTERVAL_MS).toISOString()
			: null,
		accountCount: connection.accounts.length,
		accounts: connection.accounts.map((account) => ({
			id: account.id,
			name: account.name,
			netWorthAccountId: account.netWorthAccountId,
			netWorthAccountName: account.netWorthAccount?.name ?? null,
			providerCashAccountType: account.providerCashAccountType
		})),
		createdAt: connection.createdAt.toISOString()
	}));
}

export type SyncOutcome =
	| {
			outcome: 'synced';
			importedRows: number;
			duplicateRows: number;
			/** #1870: the deletions that kept a row out, counted in `duplicateRows`. Absent when none. */
			leftOutIds?: string[];
			/** #695: rows fetched in another currency than their account's, not written. Absent when none. */
			otherCurrency?: (OtherCurrencyRows & { account: string; accountName: string })[];
			/** #1996: accounts of the connection the consent leaves out, by name. Absent when none. */
			skippedAccounts?: string[];
	  }
	| { outcome: 'throttled' }
	| { outcome: 'consent_expired' }
	| { outcome: 'unavailable' }
	/** The bank refuses even the default first-sync window: `BANK_SYNC_FIRST_LOOKBACK_DAYS` is too long for it. */
	| { outcome: 'window_refused' }
	| { outcome: 'error' };

export interface SyncBankConnectionInput {
	userId: string;
	connectionId: string;
	/** true only for an explicit user-initiated sync (PSU present) — bypasses the throttle. */
	force?: boolean;
}

export async function syncBankConnection(
	input: SyncBankConnectionInput,
	options: BankSyncOptions = {}
): Promise<SyncOutcome> {
	const { env, now, getConnector } = resolveOptions(options);
	if (!isBankSyncEnabled(env)) throw new BankSyncError('disabled');

	const connection = await prisma.bankConnection.findFirst({
		where: { id: input.connectionId, userId: input.userId }
	});
	if (!connection) {
		logReferenceRefused(input.userId, 'bank_connection');
		throw new BankSyncError('not_found');
	}
	if (connection.status === 'revoked' || connection.status === 'expired') {
		return { outcome: 'unavailable' };
	}

	const currentTime = now();
	if (
		connection.consentExpiresAt &&
		connection.consentExpiresAt.getTime() <= currentTime.getTime()
	) {
		await prisma.bankConnection.update({
			where: { id: connection.id },
			data: { status: 'expired' }
		});
		return { outcome: 'consent_expired' };
	}

	if (
		!input.force &&
		connection.lastSyncAt &&
		currentTime.getTime() - connection.lastSyncAt.getTime() < SYNC_MIN_INTERVAL_MS
	) {
		return { outcome: 'throttled' };
	}

	if (!input.force) {
		// Atomically claim the throttle slot: the read above can race with a concurrent
		// sync on the same connection, so re-check + claim in one guarded update — only
		// one of two simultaneous requests can win when lastSyncAt still matches what we
		// just read (Prisma's DateTime equality compares exact instants). It claims with the
		// ATTEMPT column only: nothing has been fetched yet, so the cursor is not touched (#763).
		const claimed = await prisma.bankConnection.updateMany({
			where: { id: connection.id, userId: input.userId, lastSyncAt: connection.lastSyncAt },
			data: { lastSyncAt: currentTime }
		});
		if (claimed.count !== 1) return { outcome: 'throttled' };
	}

	const connector = requireConnector(getConnector, connection.provider);
	const source = resolveTransactionSource(connection.provider);
	const context: ConnectionContext = {
		providerSessionId: connection.providerSessionId,
		credentialsEncrypted: connection.credentialsEncrypted,
		consentExpiresAt: connection.consentExpiresAt
	};

	const buckets = await prisma.account.findMany({
		where: {
			userId: input.userId,
			bankConnectionId: connection.id,
			providerAccountId: { not: null }
		},
		select: {
			id: true,
			name: true,
			providerAccountId: true,
			netWorthAccountId: true,
			currency: true,
			exponent: true
		}
	});

	const range = syncFetchRange(connection.lastCompleteSyncAt, currentTime, env);

	// Outside the try, so the catch can log what the attempt wrote (#1087).
	let importedRows = 0;
	let rowsLogged = false;
	try {
		let duplicateRows = 0;
		const leftOutIds: string[] = [];
		const otherCurrency = new Map<
			string,
			OtherCurrencyRows & { account: string; accountName: string }
		>();
		const { covered, leftOut } = await accountsToRead(
			connector,
			context,
			input.userId,
			connection.id,
			buckets
		);
		for (const { bucket, sessionId } of covered) {
			const fetched = await fetchWithinBankHistory(
				connector,
				context,
				sessionId,
				range,
				currentTime
			);
			// #695: before the batch, so `rowCount` counts what is written and an all-foreign fetch
			// leaves no empty batch. The cursor still advances: these rows never fit this bucket.
			const { kept: transactions, otherCurrency: skipped } = sortSyncedRowsByCurrency(
				fetched,
				bucket.currency
			);
			for (const { currency, rows } of skipped) {
				// #1502: per account, so two accounts in one currency each get their own line.
				const key = `${currency}:${bucket.id}`;
				const seen = otherCurrency.get(key);
				if (seen) seen.rows += rows;
				else
					otherCurrency.set(key, {
						currency,
						account: bucket.currency,
						accountName: bucket.name,
						rows
					});
			}
			if (transactions.length > 0) {
				const importBatchId = await createImportBatch({
					userId: input.userId,
					// The bucket here IS the Account row, so its own id. The CSV routes go through
					// resolveImportBucketAccount, which returns { accountId }; this one queried the
					// table directly. Two shapes, one meaning, and the compiler is what said so.
					accountId: bucket.id,
					source,
					fileName: connection.aspspName ?? connector.displayName,
					profile: connection.provider,
					rowCount: transactions.length,
					invalidRows: 0,
					period: range
				});
				const result = await persistImportedTransactions({
					userId: input.userId,
					accountId: bucket.id,
					importBatchId,
					source,
					transactions
				});
				importedRows += result.importedRows;
				duplicateRows += result.duplicateRows;
				leftOutIds.push(...result.leftOutIds);
			}

			// Balance enrichment, best-effort: never blocks or fails the transaction sync above.
			// Every bucket keeps the bank's last booked balance to prefill a statement (#187); the
			// net worth snapshot is written only for a bucket explicitly linked to a
			// NetWorthAccount (see linkBankAccountToNetWorth).
			if (connector.fetchAccountBalance) {
				try {
					const balance = await connector.fetchAccountBalance(context, sessionId, bucket.currency);
					if (balance) {
						await keepBookedBalance(input.userId, connection.id, bucket, balance, currentTime);
					}
					if (balance && bucket.netWorthAccountId) {
						await recordSyncedBalance(
							input.userId,
							bucket.netWorthAccountId,
							balance.balanceCents,
							currentTime,
							// The unit the connector parsed into, at the balance currency's exponent (#1500).
							{ currency: bucket.currency, exponent: balance.exponent }
						);
					}
				} catch (caught) {
					// Sanitized status only, never the provider response body: same hygiene as
					// lastSyncError, with the provider code admitted only in the shape of a code,
					// because it is text a remote host chose.
					log({
						event: EVENT.bankBalanceFetchFailed,
						attributes: bankFailureFields(connection.id, caught, 'sync_failed')
					});
				}
			}
		}

		// Every row and balance is written by now. Once: if anything below throws (a status write
		// throws when the connection was deleted meanwhile), the catch skips its own line.
		logSensitiveCreate(input.userId, importedRows, 'sync_bank_connection');
		rowsLogged = true;

		// The ONE write of the fetch cursor on this path, and it is the last statement of the try:
		// every bucket has been fetched and written by the time it runs. A throw anywhere above
		// skips it, and so does a process that dies mid-sync, so the next window still starts from
		// the last sync that got this far (#763).
		//
		// Every bucket it READ, that is. A renewal landing while this sync ran can have attached a
		// bucket after the read above; the cursor would then vouch for a bucket nothing fetched, and
		// undo the clear that renewal made (#769). So the set is read again, and the cursor is
		// written only when it is still the set that was fetched.
		//
		// An account the consent leaves out was not fetched either, so the cursor waits for it: the
		// days it misses are asked for once the member agrees to it again (#1996).
		const fetched = new Set(covered.map(({ bucket }) => bucket.id));
		const linkedNow = await linkedBucketIds(input.userId, connection.id);
		const fetchedEveryBucket = [...linkedNow].every((id) => fetched.has(id));
		await prisma.bankConnection.update({
			where: { id: connection.id },
			data: {
				lastSyncAt: currentTime,
				...(fetchedEveryBucket ? { lastCompleteSyncAt: currentTime } : {}),
				lastSyncStatus: 'ok',
				lastSyncError: null
			}
		});
		return {
			outcome: 'synced',
			importedRows,
			duplicateRows,
			...(leftOutIds.length > 0 && { leftOutIds }),
			...(otherCurrency.size > 0 && {
				otherCurrency: [...otherCurrency.values()]
			}),
			...(leftOut.length > 0 && { skippedAccounts: leftOut.map(({ name }) => name) })
		};
	} catch (caught) {
		// The rows committed before the failure: the failing bucket's are read back from the ledger by
		// the write step (`landedRows`, #660), and `null` there means nobody knows how many (#1087).
		if (!rowsLogged) {
			const landed =
				caught instanceof ImportWriteError && caught.failure.kind === 'failed'
					? caught.failure.landedRows
					: 0;
			logSensitiveCreate(
				input.userId,
				landed === null ? null : importedRows + landed,
				'sync_bank_connection'
			);
		}
		// `lastSyncAt` records the ATTEMPT, so the throttle counts a failed call against the PSD2
		// budget like any other. The cursor is deliberately absent: a failure fetched nothing it
		// can vouch for.
		await prisma.bankConnection.update({
			where: { id: connection.id },
			data: {
				lastSyncAt: currentTime,
				lastSyncStatus: 'error',
				lastSyncError: toSafeSyncErrorSummary(caught)
			}
		});
		// The provider no longer honors this session: surface as error (a re-authorization is
		// required); anything else stays a transient failure. Only for the session this sync used:
		// one renewed meanwhile is not the one that was refused.
		if (needsRenewal(caught)) {
			await prisma.bankConnection.updateMany({
				where: {
					id: connection.id,
					userId: input.userId,
					providerSessionId: connection.providerSessionId
				},
				data: { status: 'error' }
			});
		}
		// The one failure the operator can fix and the user cannot: the bank refuses even the
		// default window, so the setting has to be lowered. Said as such rather than « try again »,
		// which would never work.
		return isHistoryRefusal(caught) ? { outcome: 'window_refused' } : { outcome: 'error' };
	}
}

/** An account of the connection is not one the member consented to (#1438). */
class AccountOutsideConsentError extends Error {
	constructor(readonly coversNone: boolean) {
		super('Account outside the consent');
		this.name = 'AccountOutsideConsentError';
	}
}

/**
 * The accounts this sync reads, each with the id the connection's own session gives it, and the ones
 * the member left out of the consent. Refuses the sync, before anything is fetched, when it cannot
 * tell (#1438).
 *
 * A bucket's `providerAccountId` is a claim: a member writes it through the backup they restore.
 * The provider's account endpoints are signed for the instance, not the member, so the session is
 * the only thing that says whose account it is, and only an id the session lists is ever read.
 *
 * One account nobody can place refuses the WHOLE sync. Its bank account may be there under a new
 * id, beside a second bucket: filling that one would store the same transactions twice (#1996).
 */
async function accountsToRead<Bucket extends { providerAccountId: string | null }>(
	connector: BankConnector,
	context: ConnectionContext,
	userId: string,
	connectionId: string,
	buckets: Bucket[]
): Promise<{ covered: { bucket: Bucket; sessionId: string }[]; leftOut: Bucket[] }> {
	if (buckets.length === 0) return { covered: [], leftOut: [] };
	const session = await consentedAccounts(connector, context);
	// Before the refusal, so that an account the session does list is known for good even when another
	// one stops the sync. Before the first fetch too: a row written under the old id afterwards would
	// be stored again by the next sync.
	if (needsStableIds(buckets)) await adoptStableIds(userId, connectionId, session);
	const covered: { bucket: Bucket; sessionId: string }[] = [];
	const leftOut: Bucket[] = [];
	let unknown = 0;
	for (const bucket of buckets) {
		const found = findInSession(bucket.providerAccountId as string, session);
		// Two buckets for one bank account would each store its rows.
		const taken =
			found.kind === 'covered' && covered.some(({ sessionId }) => sessionId === found.sessionId);
		if (taken) unknown += 1;
		else if (found.kind === 'covered') covered.push({ bucket, sessionId: found.sessionId });
		else if (found.kind === 'left-out') leftOut.push(bucket);
		else unknown += 1;
	}
	if (unknown > 0 || covered.length === 0) {
		logReferenceRefused(userId, 'account');
		throw new AccountOutsideConsentError(covered.length === 0);
	}
	return { covered, leftOut };
}

/** The accounts the session covers. One the provider no longer knows covers none. */
async function consentedAccounts(
	connector: BankConnector,
	context: ConnectionContext
): Promise<BankConnectorAccount[]> {
	try {
		return await connector.listAccounts(context);
	} catch (caught) {
		if (caught instanceof EnableBankingApiError && caught.status === 404) return [];
		throw caught;
	}
}

/**
 * One account's fetch, retried ONCE with the default first-sync window when the bank refuses the
 * period and the refused window reached further back than that default.
 *
 * `BANK_SYNC_FIRST_LOOKBACK_DAYS` can ask for more history than a bank serves (it exists for sandbox
 * data frozen in the past), and a renewal or a restore that clears the cursor makes the next sync
 * ask for that whole window. Since #763 a refusal does not move the cursor, so without this retry
 * such a connection was refused on every sync, for good. A bank refusing even the default window is
 * not retried again: `syncBankConnection` reports it as `window_refused`.
 */
async function fetchWithinBankHistory(
	connector: BankConnector,
	context: ConnectionContext,
	providerAccountId: string,
	range: { from: string; to: string },
	currentTime: Date
) {
	try {
		return await connector.fetchTransactions(context, providerAccountId, range);
	} catch (caught) {
		const defaultFrom = toIsoDate(
			new Date(currentTime.getTime() - (FIRST_SYNC_LOOKBACK_DAYS - 1) * DAY_MS)
		);
		if (!isHistoryRefusal(caught) || range.from >= defaultFrom) throw caught;
		return connector.fetchTransactions(context, providerAccountId, {
			from: defaultFrom,
			to: range.to
		});
	}
}

/** The bank refused the period asked for: more history than it serves. */
function isHistoryRefusal(caught: unknown): boolean {
	return (
		caught instanceof EnableBankingApiError &&
		caught.status === 422 &&
		caught.providerCode === 'WRONG_TRANSACTIONS_PERIOD'
	);
}

/**
 * Deletes a connection. The buckets survive via `SetNull` and their transactions are untouched;
 * their NET WORTH link goes with the connection that earned it.
 *
 * ## Why the link is cleared here rather than left to `SetNull`
 *
 * `Account.bankConnectionId` is `SetNull` on purpose, because losing a connection must never delete
 * transactions. Nothing was ever written to clear the sibling `netWorthAccountId` beside it, so a
 * disconnected bucket went on pointing at a net worth account and `readNetWorthAccounts` went on
 * reporting `connected: true` from `_count.accounts`. That value is not stale: it is recomputed on
 * every load and was telling the truth about a link no code path cleared. Measured on 0.14.0
 * against a real engine, the row after the disconnect read
 * `bankConnectionId=null netWorthAccountId=set connected=true`.
 *
 * A bank link means "this net worth account is fed by a synced bucket", which is why
 * `linkBankAccountToNetWorth` refuses to create one for a bucket with no connection. Once the
 * connection is gone the claim is no longer true of anything, so it is withdrawn rather than left
 * for the reader to notice.
 *
 * ## Ordering, and why one transaction
 *
 * The buckets are found BY the connection, so they have to be updated before the row that
 * identifies them is deleted. Both statements share one interactive transaction: a delete that
 * succeeded while the clearing did not would leave exactly the state this function exists to
 * prevent, with nothing left to find the buckets by.
 *
 * ## What it deliberately does not touch
 *
 * A MANUAL or CSV bucket's link. Those are set from the /net-worth switch and from the import
 * path, carry no `providerAccountId`, and have nothing to do with any bank. The `where` names the
 * connection, so the blast radius is exactly the buckets that connection owned.
 *
 * A user who wants the link back after re-authorising re-links on /imports/bank-connections. That
 * is a real change: before, a reconnect through `resolveImportBucketAccount`'s relink silently
 * resumed balance sync into whatever the link had been.
 *
 * ## The consent at the bank (#832)
 *
 * Withdrawn first, while the row still names it: a server stopped or a write refused in between
 * leaves a connection the member deletes again, and the second withdrawal finds the consent already
 * over. Null when the member has no such connection, and then nobody was asked anything; a request
 * that another one overtook while the provider answered still says what it was told.
 */
export async function deleteBankConnection(
	userId: string,
	connectionId: string,
	env: NodeJS.ProcessEnv = process.env
): Promise<{ consentsKept: string[] } | null> {
	const held = await heldConsents(prisma, userId, connectionId);
	const consentsKept = await withdrawConsents(held, env);
	const found = await prisma.$transaction(async (tx) => {
		await tx.account.updateMany({
			where: { userId, bankConnectionId: connectionId },
			data: { syncedBalanceDate: null, syncedBalanceCents: null }
		});
		await tx.account.updateMany({
			where: { userId, bankConnectionId: connectionId, netWorthAccountId: { not: null } },
			data: { netWorthAccountId: null }
		});
		const deleted = await tx.bankConnection.deleteMany({
			where: { id: connectionId, userId }
		});
		return deleted.count > 0;
	});
	return found || held.length > 0 ? { consentsKept } : null;
}

/** A balance a statement can state: booked, on a named day, and final for that day. */
function isStatementBalance({ balanceType, asOf }: FetchedAccountBalance, now: Date): boolean {
	if (!asOf || asOf > now) return false;
	return balanceType === 'CLBD' || (balanceType === 'ITBD' && asOf < utcDay(now));
}

/**
 * Keeps the bank's booked balance on the account, to prefill the next statement (#187). Any other
 * kind, an undated or future one, or one the account's pair cannot hold exactly is left out.
 */
async function keepBookedBalance(
	userId: string,
	connectionId: string,
	bucket: Denomination & { id: string },
	balance: FetchedAccountBalance,
	now: Date
): Promise<void> {
	if (!balance.asOf || !isStatementBalance(balance, now)) return;
	if (balance.currency !== bucket.currency) return;
	const cents = rescaleMinorUnits(balance.balanceCents, balance.exponent, bucket.exponent);
	if (cents === null) return;
	await prisma.account.updateMany({
		// The connection too: one deleted during this sync has just cleared the pair.
		where: { id: bucket.id, userId, bankConnectionId: connectionId },
		data: {
			syncedBalanceDate: utcDay(balance.asOf),
			syncedBalanceCents: cents
		}
	});
}

/** This session is of no more use: the provider rejects it, or it covers no account here. */
function needsRenewal(caught: unknown): boolean {
	if (caught instanceof AccountOutsideConsentError) return caught.coversNone;
	return (
		caught instanceof EnableBankingApiError && (caught.status === 401 || caught.status === 403)
	);
}

/**
 * Machine summary only — never a raw provider message/body (a provider error can echo
 * request payloads). Our own Error messages are safe static strings but are still
 * reduced to a generic marker: lastSyncError is a diagnostic slot, not a log.
 */
function toSafeSyncErrorSummary(caught: unknown): string {
	if (caught instanceof EnableBankingApiError) {
		const code = caught.providerCode ? `:${caught.providerCode}` : '';
		return `http_${caught.status}${code}`.slice(0, LAST_SYNC_ERROR_MAX_LENGTH);
	}
	if (caught instanceof AccountOutsideConsentError) return 'account_outside_consent';
	return 'sync_failed';
}
