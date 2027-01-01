import { getBankProviderBaseUrl, isBankSyncEnabled } from '$lib/server/banking/config';
import { fetchWithRedirectGuard } from '$lib/server/net/redirectGuard';
import {
	createEnableBankingJwt,
	EnableBankingConfigurationError,
	getEnableBankingCredentials
} from './jwt';

/**
 * Gated HTTP client for the Enable Banking API. This is the ONLY code path allowed
 * to reach the provider: every request re-checks isBankSyncEnabled() and validates
 * the base URL through the BANK_SYNC_ALLOWED_HOSTS allowlist (https-only) — there is
 * no bypass, so disabling the flag structurally prevents any network call.
 *
 * Error discipline: thrown errors carry the HTTP status and, when the provider
 * returns one, its machine-readable error code — NEVER the raw response body, query
 * params or headers (they can echo authorization codes, IBANs or transaction data).
 */

const DEFAULT_BASE_URL = 'https://api.enablebanking.com';

export class EnableBankingApiError extends Error {
	constructor(
		readonly status: number,
		/** Provider's machine-readable error code when present (e.g. ASPSP_RATE_LIMIT_EXCEEDED). */
		readonly providerCode: string | null,
		message: string
	) {
		super(message);
		this.name = 'EnableBankingApiError';
	}
}

export interface EnableBankingHttpOptions {
	env?: NodeJS.ProcessEnv;
	/** Injectable for tests — the automated suite never performs a real network call. */
	fetchImpl?: typeof fetch;
	now?: () => Date;
}

export interface EnableBankingRequestInput {
	/** A DELETE answers null: its body says nothing the status does not. */
	method?: 'GET' | 'POST' | 'DELETE';
	path: string;
	query?: Record<string, string | undefined>;
	body?: unknown;
	signal?: AbortSignal;
}

/** Performs one authenticated API request and returns the parsed JSON body. */
export async function enableBankingRequest(
	input: EnableBankingRequestInput,
	options: EnableBankingHttpOptions = {}
): Promise<unknown> {
	const env = options.env ?? process.env;
	if (!isBankSyncEnabled(env)) {
		throw new Error('Bank sync is disabled (BANK_SYNC_ENABLED)');
	}

	const baseUrl = getBankProviderBaseUrl(env.ENABLE_BANKING_BASE_URL || DEFAULT_BASE_URL, env);
	if (!baseUrl) {
		throw new Error('Enable Banking base URL is not allowlisted (BANK_SYNC_ALLOWED_HOSTS)');
	}

	const credentials = getEnableBankingCredentials(env);
	if (!credentials) {
		throw new EnableBankingConfigurationError(
			'Enable Banking credentials are not configured: set ENABLE_BANKING_APP_ID plus ENABLE_BANKING_PRIVATE_KEY or ENABLE_BANKING_PRIVATE_KEY_PATH'
		);
	}

	const url = new URL(`${baseUrl}${input.path}`);
	for (const [key, value] of Object.entries(input.query ?? {})) {
		if (value !== undefined) url.searchParams.set(key, value);
	}

	const token = await createEnableBankingJwt(credentials, options.now?.() ?? new Date());
	const fetchImpl = options.fetchImpl ?? fetch;
	// #215: do not blind-follow redirects. Every redirect target is re-validated against the SAME
	// allowlist as the base URL (getBankProviderBaseUrl), so a compromised/MITM'd provider cannot
	// bounce this authenticated fetch to an internal host. A non-allowlisted target throws.
	const response = await fetchWithRedirectGuard(
		url.toString(),
		{
			method: input.method ?? 'GET',
			headers: {
				Authorization: `Bearer ${token}`,
				...(input.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
				Accept: 'application/json'
			},
			...(input.body !== undefined ? { body: JSON.stringify(input.body) } : {}),
			signal: input.signal
		},
		{
			fetchImpl,
			upstream: 'bank_provider',
			// A redirected DELETE can go on as a GET, whose 200 would read as « deleted » (#832).
			isRedirectTargetAllowed: (target) =>
				input.method !== 'DELETE' && getBankProviderBaseUrl(target.href, env) !== null
		}
	);

	if (!response.ok) {
		throw new EnableBankingApiError(
			response.status,
			await readProviderErrorCode(response),
			`Enable Banking API error (status ${response.status})`
		);
	}

	if (input.method === 'DELETE') return null;

	try {
		return await response.json();
	} catch {
		throw new EnableBankingApiError(
			response.status,
			null,
			'Enable Banking API returned invalid JSON'
		);
	}
}

/** Extracts only the provider's error `code` field — never the message or full body. */
/**
 * A provider machine code: upper-case letters, digits and underscores. Anything else in those
 * fields is provider text, which never reaches `lastSyncError` (see the sync service).
 */
const PROVIDER_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * The provider's machine code, from `error` or from `code`. Refusals are reported with the HTTP
 * status as a NUMBER in `code` and the machine code in `error` (the 422 WRONG_TRANSACTIONS_PERIOD
 * body quoted in securo-finance/securo#655 and we-promise/sure#2989), so reading `code` alone
 * returned no code for exactly the refusal the sync service needs to recognise (#763).
 */
async function readProviderErrorCode(response: Response): Promise<string | null> {
	try {
		const body: unknown = await response.json();
		if (typeof body !== 'object' || body === null) return null;
		for (const field of ['error', 'code'] as const) {
			const value = (body as Record<string, unknown>)[field];
			if (typeof value === 'string' && PROVIDER_CODE_PATTERN.test(value)) return value;
		}
		return null;
	} catch {
		return null;
	}
}
