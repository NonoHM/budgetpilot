import { randomUUID } from 'node:crypto';
import { constantTimeEquals } from '$lib/server/banking/constantTime';
import { filterBalancesByCurrency, selectPreferredBalance } from '$lib/domain/bankBalance';
import type { ImportedTransaction, ImportedTransactionType } from '$lib/server/import/types';
import {
	DEFAULT_EXPONENT,
	isValidCurrencyCode,
	parseMoney,
	withoutFractionZeros
} from '$lib/domain/money';
import { denominationOf } from '$lib/domain/currencies';
import { isStorableIsoDate, isStorableYear } from '$lib/domain/transaction';
import {
	buildPreviewRowId,
	sanitizeImportedText,
	UNCLASSIFIED_CATEGORY
} from '$lib/server/import/utils/safety';
import {
	EnableBankingApiError,
	enableBankingRequest,
	type EnableBankingHttpOptions
} from '$lib/server/banking/enablebanking/http';
import {
	aspspsResponseSchema,
	balancesResponseSchema,
	createSessionResponseSchema,
	sessionStatusResponseSchema,
	startAuthorizationResponseSchema,
	transactionsResponseSchema,
	type EnableBankingAccountResource,
	type EnableBankingTransaction
} from '$lib/server/banking/enablebanking/schemas';
import type {
	AuthorizationCallbackInput,
	BankAspsp,
	BankConnectionLifecycleStatus,
	BankConnector,
	BankConnectorAccount,
	ConnectionContext,
	CreateConnectionInput,
	EstablishedConnection,
	FetchedAccountBalance,
	FetchTransactionsRange,
	PendingAuthorization
} from './types';

/** Consent length requested from the ASPSP — most banks cap around 180 days anyway. */
const CONSENT_REQUEST_DAYS = 180;
/** Defensive cap on transaction pagination; exceeded = loud failure, never silent truncation. */
const MAX_TRANSACTION_PAGES = 100;

/**
 * Session statuses observed in the Enable Banking docs. AUTHORIZED is the only one
 * documented exhaustively; the rest of the mapping is conservative (unknown => error)
 * and must be confirmed against the real sandbox in step 4c.
 */
const SESSION_STATUS_MAP: Record<string, BankConnectionLifecycleStatus> = {
	AUTHORIZED: 'active',
	EXPIRED: 'expired',
	REVOKED: 'revoked',
	CANCELLED: 'revoked',
	CLOSED: 'revoked'
};

/** How long a deletion waits for the provider: the member is looking at the page (#832). */
const WITHDRAWAL_TIMEOUT_MS = 10_000;

/**
 * The refusals of `DELETE /sessions/{id}` that say the consent is already over, from the ErrorCode
 * list of https://enablebanking.com/docs/api/reference/ (read 2027-01-01). Read by code and never by
 * status: a 401 is also an unsigned request and a 404 also a wrong address, and neither ends anything.
 */
const SESSION_OVER_CODES = new Set([
	'CLOSED_SESSION',
	'EXPIRED_SESSION',
	'REVOKED_SESSION',
	'SESSION_DOES_NOT_EXIST'
]);

/**
 * Real Enable Banking implementation of the BankConnector contract.
 *
 * Auth model: every API call is signed with the app-level JWT derived from env
 * (see enablebanking/jwt.ts) — the provider session holds NO per-connection secret,
 * which is why completeAuthorization returns credentialsEncrypted: null (documented
 * deliberately: there is nothing to encrypt; the session id alone is useless without
 * the app private key, which never leaves env).
 *
 * Transaction date choice (deliberate, documented): booking_date — the date the
 * transaction is booked on the account, which is what bank statements and the CSV
 * exports we already import use (e.g. Banque Populaire's "Date de comptabilisation").
 * value_date is the interest/value date and can differ (weekends, card settlement lag),
 * so using it would silently shift displayed dates relative to CSV imports of the same
 * account. Fallback chain for ASPSPs omitting booking_date: value_date, then
 * transaction_date. Only status BOOK transactions are imported: pending (PDNG) entries
 * can mutate or disappear, which would poison content-fingerprint deduplication.
 *
 * Step-4c sandbox validation results (real API, Mock ASPSP, 2026-07-19 — see
 * enablebanking/enablebanking.sandbox-validation.ts):
 * - SessionStatus: only AUTHORIZED observable live (a sandbox session can't be driven
 *   into the other states); the conservative unknown→error mapping stays as designed.
 * - GET /sessions/{id}: `accounts` IS bare uid strings, as assumed — plus an
 *   `accounts_data` array ({uid, identification_hash(es)}) that carries NO display
 *   names, confirming the capture-names-at-POST-/sessions strategy is required.
 * - entry_reference: present on 100/100 rows and byte-identical across two
 *   consecutive fetches — the provider-key dedup path is safe for this ASPSP;
 *   transaction_id was null throughout, so it could not have served instead.
 * - Pagination: continuation_key present at 100 rows/page, as implemented.
 * - The sandbox dataset is STATIC (booking dates 2020-2021): a first sync's 90-day
 *   lookback legitimately imports 0 rows there — not a defect of this connector.
 */
export class EnableBankingConnector implements BankConnector {
	readonly id = 'enablebanking';
	readonly displayName = 'Enable Banking';

	constructor(private readonly httpOptions: EnableBankingHttpOptions = {}) {}

	async listBanks(country: string): Promise<BankAspsp[]> {
		const raw = await enableBankingRequest(
			{ path: '/aspsps', query: { country } },
			this.httpOptions
		);
		const parsed = aspspsResponseSchema.parse(raw);
		return parsed.aspsps.map((aspsp) => ({ name: aspsp.name, country: aspsp.country }));
	}

	async createConnection(input: CreateConnectionInput): Promise<PendingAuthorization> {
		if (!input.aspsp) {
			throw new Error('Missing ASPSP selection');
		}
		const state = randomUUID();
		const now = this.now();
		const validUntil = new Date(now.getTime() + CONSENT_REQUEST_DAYS * 24 * 60 * 60 * 1000);
		const raw = await enableBankingRequest(
			{
				method: 'POST',
				path: '/auth',
				body: {
					access: { valid_until: validUntil.toISOString() },
					aspsp: { name: input.aspsp.name, country: input.aspsp.country },
					state,
					redirect_url: input.redirectUrl,
					psu_type: 'personal'
				}
			},
			this.httpOptions
		);
		const parsed = startAuthorizationResponseSchema.parse(raw);
		return { authorizationUrl: parsed.url, state };
	}

	async completeAuthorization(input: AuthorizationCallbackInput): Promise<EstablishedConnection> {
		const callbackState = input.params.state;
		if (!callbackState || !constantTimeEquals(callbackState, input.expectedState)) {
			throw new Error('Authorization state mismatch');
		}
		const code = input.params.code;
		if (!code) {
			throw new Error('Missing authorization code');
		}
		const raw = await enableBankingRequest(
			{ method: 'POST', path: '/sessions', body: { code } },
			this.httpOptions
		);
		const parsed = createSessionResponseSchema.parse(raw);
		const accounts = (parsed.accounts ?? []).map(toConnectorAccount);
		// #695: one call per account that omits its currency, member present (not the unattended budget).
		await Promise.all(
			accounts.map(async (account) => {
				account.currency ??= await this.balancesCurrency(account.id);
			})
		);
		return {
			providerSessionId: parsed.session_id,
			// Deliberately null: Enable Banking auth is app-level (env-held private key),
			// the session carries no per-connection secret to encrypt at rest.
			credentialsEncrypted: null,
			consentExpiresAt: parseProviderDate(parsed.access?.valid_until),
			accounts
		};
	}

	async listAccounts(connection: ConnectionContext): Promise<BankConnectorAccount[]> {
		const sessionId = this.requireSession(connection);
		const raw = await enableBankingRequest(
			{ path: `/sessions/${encodeURIComponent(sessionId)}` },
			this.httpOptions
		);
		const parsed = sessionStatusResponseSchema.parse(raw);
		// Bare uids only at this endpoint — names/currencies were captured at
		// authorization time (EstablishedConnection.accounts) and live in step-4b's
		// persistence; this fallback keeps the contract honest without inventing names.
		// A missing list is not an empty consent: the sync reads the second as « renew » (#1438).
		if (!parsed.accounts) throw new Error('Enable Banking session without an account list');
		const hashes = new Map(
			(parsed.accounts_data ?? []).map((account) => [account.uid, account.identification_hash])
		);
		return parsed.accounts.map((uid, index) => ({
			id: uid,
			stableId: hashes.get(uid) ?? null,
			name: `Compte ${index + 1}`,
			currency: null
		}));
	}

	async fetchTransactions(
		connection: ConnectionContext,
		accountId: string,
		range: FetchTransactionsRange
	): Promise<ImportedTransaction[]> {
		this.requireSession(connection);
		this.assertConsentNotExpired(connection);
		if (range.from > range.to) {
			throw new Error('Invalid date range');
		}

		const transactions: ImportedTransaction[] = [];
		let continuationKey: string | undefined;
		// EVERY PAGE IS COLLECTED BEFORE ANYTHING IS PERSISTED, and that is load bearing rather
		// than incidental. The deduplication ordinal is now handed out by the write path over one
		// batch (`import/dedupeRecompute.ts`), so a group spanning two pages keeps counting only
		// because the whole fetch reaches `persistImportedTransactions` in a single call. Persisting
		// page by page would restart the numbering at every page boundary, and the same transaction
		// would key differently on the next sync and import again.
		for (let page = 0; ; page += 1) {
			if (page >= MAX_TRANSACTION_PAGES) {
				throw new Error('Enable Banking pagination exceeded the defensive page cap');
			}
			const raw = await enableBankingRequest(
				{
					path: `/accounts/${encodeURIComponent(accountId)}/transactions`,
					query: { date_from: range.from, date_to: range.to, continuation_key: continuationKey }
				},
				this.httpOptions
			);
			const parsed = transactionsResponseSchema.parse(raw);
			for (const transaction of parsed.transactions) {
				const mapped = mapTransaction(transaction, transactions.length);
				if (mapped) transactions.push(mapped);
			}
			if (!parsed.continuation_key) break;
			continuationKey = parsed.continuation_key;
		}
		return transactions;
	}

	/** « PSU's bank consent will be closed automatically if possible », says the API reference. */
	async withdrawConsent(connection: ConnectionContext): Promise<void> {
		const sessionId = this.requireSession(connection);
		try {
			await enableBankingRequest(
				{
					method: 'DELETE',
					path: `/sessions/${encodeURIComponent(sessionId)}`,
					signal: AbortSignal.timeout(WITHDRAWAL_TIMEOUT_MS)
				},
				this.httpOptions
			);
		} catch (caught) {
			const over =
				caught instanceof EnableBankingApiError &&
				SESSION_OVER_CODES.has(caught.providerCode ?? '');
			if (!over) throw caught;
		}
	}

	async getConnectionStatus(connection: ConnectionContext): Promise<BankConnectionLifecycleStatus> {
		if (!connection.providerSessionId) return 'revoked';
		if (
			connection.consentExpiresAt &&
			connection.consentExpiresAt.getTime() <= this.now().getTime()
		) {
			return 'expired';
		}
		try {
			const raw = await enableBankingRequest(
				{ path: `/sessions/${encodeURIComponent(connection.providerSessionId)}` },
				this.httpOptions
			);
			const parsed = sessionStatusResponseSchema.parse(raw);
			return SESSION_STATUS_MAP[parsed.status] ?? 'error';
		} catch (caught) {
			if (caught instanceof EnableBankingApiError && caught.status === 404) return 'revoked';
			return 'error';
		}
	}

	/**
	 * GET /accounts/{id}/balances → one FetchedAccountBalance, or null when nothing usable
	 * survives currency filtering/parsing (a normal outcome, not an error — see the
	 * contract's doc comment). Sign: parsed via parseSignedDecimalAmountCents (NOT the
	 * transaction parser — see its doc comment), so a negative provider amount (e.g. an
	 * overdrawn account or a LOAN balance expressed as negative) is preserved. Whether a
	 * LOAN account's amount is actually negative in practice is unconfirmed beyond the Mock
	 * ASPSP sandbox (see enablebanking.sandbox-validation.ts) — the parsing itself is no
	 * longer the source of ambiguity, only the provider's own convention is.
	 */
	async fetchAccountBalance(
		connection: ConnectionContext,
		accountId: string,
		accountCurrency: string
	): Promise<FetchedAccountBalance | null> {
		this.requireSession(connection);
		const raw = await enableBankingRequest(
			{ path: `/accounts/${encodeURIComponent(accountId)}/balances` },
			this.httpOptions
		);
		const parsed = balancesResponseSchema.parse(raw);

		const candidates = parsed.balances
			.map((balance) => {
				// NOT parseDecimalAmountCents: that parser is transaction-specific and always
				// returns an absolute magnitude, because transactions reconstruct their sign
				// separately from credit_debit_indicator. A balance amount carries its own
				// sign directly in the string (e.g. an overdrawn/negative balance) — using the
				// absolute parser here would silently strip it (security-reviewed finding).
				// #1500: at the balance currency's exponent, carried out with it.
				const exponent =
					denominationOf(balance.balance_amount.currency.trim().toUpperCase())?.exponent ??
					DEFAULT_EXPONENT;
				const amountCents = parseSignedDecimalAmountCents(balance.balance_amount.amount, exponent);
				if (amountCents === null) return null;
				return {
					balanceType: balance.balance_type,
					amountCents,
					exponent,
					currency: balance.balance_amount.currency,
					// Never `last_change_date_time`: when the record moved, not the day the balance is of.
					asOfRaw: balance.reference_date ?? null
				};
			})
			.filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);

		const selected = selectPreferredBalance(filterBalancesByCurrency(candidates, accountCurrency));
		if (!selected) return null;

		return {
			balanceCents: selected.amountCents,
			currency: selected.currency,
			exponent: selected.exponent,
			balanceType: selected.balanceType,
			asOf: parseProviderDate(selected.asOfRaw)
		};
	}

	/**
	 * The one currency every balance of the account names, or null (#695). Read only for an account
	 * whose resource omits its currency, at authorization, so the bucket is created in the right one
	 * before any row is written. Two currencies, none, a code off the ISO 4217 table or a failed call
	 * all mean unknown: the connection is never refused for it, the service falls back to the
	 * member's base currency and rows in another one are listed at each sync.
	 */
	private async balancesCurrency(accountId: string): Promise<string | null> {
		try {
			const raw = await enableBankingRequest(
				{ path: `/accounts/${encodeURIComponent(accountId)}/balances` },
				this.httpOptions
			);
			const codes = new Set(
				balancesResponseSchema
					.parse(raw)
					.balances.map((balance) => normalizeProviderCurrency(balance.balance_amount.currency))
			);
			return codes.size === 1 ? [...codes][0] : null;
		} catch {
			return null;
		}
	}

	private requireSession(connection: ConnectionContext): string {
		if (!connection.providerSessionId) {
			throw new Error('Connection has no provider session');
		}
		return connection.providerSessionId;
	}

	private assertConsentNotExpired(connection: ConnectionContext): void {
		if (
			connection.consentExpiresAt &&
			connection.consentExpiresAt.getTime() <= this.now().getTime()
		) {
			throw new Error('Connection consent has expired');
		}
	}

	private now(): Date {
		return this.httpOptions.now?.() ?? new Date();
	}
}

function toConnectorAccount(account: EnableBankingAccountResource): BankConnectorAccount {
	const explicitName = sanitizeImportedText(account.name ?? account.product ?? '');
	return {
		id: account.uid,
		stableId: account.identification_hash ?? null,
		// IBAN fallback is masked to its last 4 characters (security review L2): a full
		// IBAN must never become a displayed/persisted account name.
		name: explicitName || maskIbanTail(account.account_id?.iban) || 'Compte bancaire',
		currency: normalizeProviderCurrency(account.currency),
		cashAccountType: account.cash_account_type ?? null,
		hasCreditLimit: account.credit_limit != null
	};
}

/**
 * A provider's account currency, as a code on the repository's ISO 4217 table, or null when the
 * provider did not say or said something off the table (#695).
 *
 * A trust boundary: the value lands on `Account.currency`, and the backup refuses a malformed code,
 * so a garbled one would make the member's own export unrestorable. Uppercased first, because
 * lowercase is the realistic deviation. Null used to be EUR here, a guess stamped on every synced
 * row; now the connector asks the account's balances, then the sync service falls back to the
 * member's base currency for good (rows in another currency are listed, `sortSyncedRowsByCurrency`).
 */
function normalizeProviderCurrency(currency: string | null | undefined): string | null {
	return denominationOf(currency?.trim().toUpperCase() ?? '')?.currency ?? null;
}

function maskIbanTail(iban: string | null | undefined): string | null {
	const trimmed = iban?.trim();
	if (!trimmed) return null;
	return `Compte ****${trimmed.slice(-4)}`;
}

/** Maps one provider transaction; returns null for entries we deliberately skip (non-BOOK). */
export function mapTransaction(
	transaction: EnableBankingTransaction,
	position: number
): ImportedTransaction | null {
	if (transaction.status && transaction.status !== 'BOOK') return null;

	const indicator = transaction.credit_debit_indicator;
	if (indicator !== 'CRDT' && indicator !== 'DBIT') {
		throw new Error('Enable Banking transaction has an unknown credit/debit indicator');
	}
	const type: ImportedTransactionType = indicator === 'CRDT' ? 'income' : 'expense';

	// #695: the currency the provider declares on the row, compared with the bucket before any write
	// (`sortSyncedRowsByCurrency`) and again by the #600 persist backstop. Three letters or the fetch
	// aborts, like an unparseable amount: a provider fault, never a guess.
	const declaredCurrency = transaction.transaction_amount.currency.trim().toUpperCase();
	if (!isValidCurrencyCode(declaredCurrency)) {
		throw new Error('Enable Banking transaction has an unusable currency');
	}

	// #1500: read at that currency's ISO 4217 exponent. A code off the table is read in hundredths:
	// no bucket holds it, so the row is listed as another currency and never stored.
	const exponent = denominationOf(declaredCurrency)?.exponent ?? DEFAULT_EXPONENT;
	const absAmountCents = parseDecimalAmountCents(transaction.transaction_amount.amount, exponent);
	if (absAmountCents === null || absAmountCents === 0) {
		throw new Error('Enable Banking transaction has an unparseable amount');
	}
	const amountCents = type === 'income' ? absAmountCents : -absAmountCents;

	const date =
		transaction.booking_date ?? transaction.value_date ?? transaction.transaction_date ?? null;
	if (!date) {
		throw new Error('Enable Banking transaction has no usable date');
	}
	// #758. The provider's string reached `persist.ts` unchecked, where a year 0000 row reads back
	// as 2000 on MariaDB and throws `22008` on PostgreSQL. Refused by the same predicate every CSV
	// row and every restore passes, and the same way this function refuses an unknown indicator.
	if (!isStorableIsoDate(date)) {
		throw new Error('Enable Banking transaction has an unusable date');
	}

	const remittance = (transaction.remittance_information ?? []).join(' ').trim();
	const counterparty = type === 'expense' ? transaction.creditor?.name : transaction.debtor?.name;
	const label = sanitizeImportedText(remittance || counterparty || '') || 'OPERATION BANCAIRE';

	// Built here rather than inside the branch below so `date` keeps the narrowing the guard
	// above gave it: TypeScript drops it inside a nested function, and a closure was the first
	// shape tried. The ternary is lazy, so the counter is still consumed only on the fallback
	// branch, and a provider emitting entry_reference never advances an ordinal it will not use.
	//
	// `category` left the key in v2: it was the constant UNCLASSIFIED_CATEGORY here, so it never
	// distinguished anything.
	const entryReference = transaction.entry_reference?.trim() ?? '';

	return {
		id: buildPreviewRowId('eb', position, date, label, absAmountCents),
		date,
		label,
		amountCents,
		// Never a pre-filled category: categorization belongs exclusively to the rules
		// pipeline (same constraint as the mock connector and CSV profiles).
		category: UNCLASSIFIED_CATEGORY,
		source: 'enablebanking',
		declaredCurrency,
		exponent,
		metadata: {
			reference: entryReference,
			notes: label,
			type,
			// #652: the one field on this connector that reaches a real (non-JSON) column,
			// `Transaction.bankOperationType`, without going through `sanitizeImportedText` first —
			// bank/ASPSP-supplied free text, same crash class as an unsanitised CSV label. `label`
			// two lines above and `explicitName` in the account resolver above are already guarded;
			// this was the gap.
			bankOperationType: transaction.bank_transaction_code?.description
				? sanitizeImportedText(transaction.bank_transaction_code.description)
				: undefined
		}
	};
}

/**
 * Parses a provider datetime string into a Date; null when absent, unparseable, or dated in a year
 * no engine stores faithfully (#758). Its callers already treat null as « the provider did not
 * say »: a consent expiry the app cannot store is one it does not know, never one it guesses.
 *
 * A datetime rather than a calendar date, so the year is judged on the UTC instant through
 * `isStorableYear`, the comparison `isStorableIsoDate` itself makes, as the restore validator does.
 */
export function parseProviderDate(value: string | null | undefined): Date | null {
	if (!value) return null;
	const parsed = new Date(value);
	if (Number.isNaN(parsed.getTime())) return null;
	return isStorableYear(parsed.getUTCFullYear()) ? parsed : null;
}

/**
 * Parses the API's decimal string amounts ("12.34") into absolute cents; null on bad input.
 *
 * The grammar lives in `domain/money.ts` rather than in a regex here, which is what stops this
 * file's idea of an acceptable amount drifting from the four CSV profiles'. One deliberate
 * widening comes with that: the shared grammar also accepts inner whitespace and a comma decimal
 * separator, which this regex refused. The refusal was not a protection, it was an ABORT (see
 * `fetchAccountTransactions`), so accepting more here can only turn a failed fetch into a parsed
 * amount. What is still refused is the case that matters: more fraction digits than the exponent.
 */
function parseDecimalAmountCents(value: string, exponent: number): number | null {
	const parsed = parseMoney(withoutTrailingZeros(value), { requireSafeInteger: true, exponent });
	return parsed === null ? null : Math.abs(parsed.minorUnits);
}

/**
 * Same decimal grammar as parseDecimalAmountCents, but SIGNED — a balance amount carries its
 * own sign directly (unlike a transaction amount, whose sign is reconstructed separately from
 * credit_debit_indicator by mapTransaction). Deliberately a distinct function rather than an
 * "absolute" flag on the transaction parser: the two call sites must never accidentally swap
 * signedness again (see fetchAccountBalance's doc comment / security review finding).
 */
function parseSignedDecimalAmountCents(value: string, exponent: number): number | null {
	return (
		parseMoney(withoutTrailingZeros(value), { requireSafeInteger: true, exponent })?.minorUnits ??
		null
	);
}

/**
 * « 1500.00 » for a currency with no minor unit is 1500 (#1500): a provider writes a machine decimal,
 * a dot and no grouping, so zeros after the last significant fraction digit change no value. Only
 * that shape: a comma or a second separator is left as written, and `parseMoney` judges it.
 */
function withoutTrailingZeros(value: string): string {
	return /^\s*[+-]?\d+\.\d+\s*$/.test(value) ? withoutFractionZeros(value.trim()) : value;
}
