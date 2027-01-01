import { fail, redirect, type Actions } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import * as m from '$lib/paraglide/messages';
import { actionFailure } from '$lib/server/actionFailure';
import { requireUser } from '$lib/server/auth';
import { logRequestFailure } from '$lib/server/logging/requestFailure';
import { isBankSyncEnabled } from '$lib/server/banking/config';
import { BANK_LIST_FALLBACK_CODE, type BankListFailureCode } from '$lib/domain/failureCodes';
import { recogniseBankListFailure } from '$lib/server/banking/failures';
import { failureCode } from '$lib/server/errors';
import {
	BankSyncError,
	deleteBankConnection,
	listBankAspsps,
	listUserBankConnections,
	startBankAuthorization,
	syncBankConnection,
	type SyncOutcome
} from '$lib/server/banking/sync/service';
import {
	createNetWorthAccount,
	linkBankAccountToNetWorth,
	readLinkableNetWorthAccounts
} from '$lib/server/net-worth/service';
import { isBankSyncStartRateLimited, recordBankSyncStartAttempt } from '$lib/server/auth/rateLimit';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { normalizeId } from '$lib/server/transactions/where';
import type { PageServerLoad } from './$types';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveCreate, logSensitiveDelete } from '$lib/server/logging/data';

/** The only provider exposed in the UI (the mock connector stays test/demo-only). */
const PROVIDER = 'enablebanking';
const COUNTRY_PATTERN = /^[A-Za-z]{2}$/;
const DEFAULT_COUNTRY = 'FR';

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	// $env/dynamic/private is the explicit source here, so this route never depends on
	// process.env being backfilled from .env (which vite.config.ts only does in dev).
	const enabled = isBankSyncEnabled(env);

	const countryParam = url.searchParams.get('country') ?? '';
	const country = COUNTRY_PATTERN.test(countryParam) ? countryParam.toUpperCase() : DEFAULT_COUNTRY;

	const [connections, linkableNetWorthAccounts] = await Promise.all([
		listUserBankConnections(user.id),
		readLinkableNetWorthAccounts(user.id)
	]);

	// Provider-supplied bank list for the connect form; unavailable ≠ empty (the form
	// must not silently offer nothing when the provider call fails).
	let banks: string[] | null = null;
	// WHY there is no list, when there is none (#524). The bare `catch` this replaces discarded a
	// classification the banking layer had already made, so a missing private key and a provider
	// outage produced the same sentence telling the operator to try again later. `not_configured` is
	// the one that sentence is simply false about: the other two may clear on their own, and it
	// cannot, because nothing changes until the operator changes it.
	let banksFailureCode: BankListFailureCode | null = null;
	if (enabled) {
		try {
			banks = (await listBankAspsps(PROVIDER, country, { env })).map((bank) => bank.name);
		} catch (caught) {
			logRequestFailure(caught);
			banks = null;
			banksFailureCode = failureCode(caught, recogniseBankListFailure, BANK_LIST_FALLBACK_CODE);
		}
	}

	return {
		enabled,
		country,
		connections,
		linkableNetWorthAccounts,
		banks,
		banksFailureCode,
		connected: url.searchParams.get('connected') === '1',
		errorMessage: mapCallbackError(url.searchParams.get('error'))
	};
};

export const actions: Actions = {
	start: async ({ locals, request, url, getClientAddress }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const bank = getFormValue(formData, 'bank');
		const countryValue = getFormValue(formData, 'country');
		if (!bank || bank.length > 200 || !COUNTRY_PATTERN.test(countryValue)) {
			return fail(400, { error: m.bank_connections_error_generic() });
		}

		const ip = resolveClientAddress({ getClientAddress, request });
		const trip = await isBankSyncStartRateLimited(user.id, ip);
		if (trip) {
			logWorkRateLimited('BANK_SYNC_START', trip, user.id);
			return fail(429, { error: m.bank_connections_error_too_many_attempts() });
		}
		await recordBankSyncStartAttempt(user.id, ip);

		let authorizationUrl: string;
		try {
			const started = await startBankAuthorization(
				{
					userId: user.id,
					provider: PROVIDER,
					aspspName: bank,
					aspspCountry: countryValue.toUpperCase(),
					origin: url.origin
				},
				{ env }
			);
			authorizationUrl = started.authorizationUrl;
		} catch (caught) {
			return bankSyncRefused(caught);
		}
		// Outside the try block: a thrown redirect must never be swallowed by the catch. The bank's page
		// is another origin, which SvelteKit 3 refuses unless allowed; the URL is the provider's reply,
		// never the member's input, and `true` still refuses `javascript:` and `data:` (#1336).
		redirect(303, authorizationUrl, { external: true });
	},

	renew: async ({ locals, request, url, getClientAddress }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const connectionId = normalizeId(getFormValue(formData, 'connectionId'));
		if (!connectionId) return fail(400, { error: m.bank_connections_error_generic() });

		const ip = resolveClientAddress({ getClientAddress, request });
		const trip = await isBankSyncStartRateLimited(user.id, ip);
		if (trip) {
			logWorkRateLimited('BANK_SYNC_START', trip, user.id);
			return fail(429, { error: m.bank_connections_error_too_many_attempts() });
		}
		await recordBankSyncStartAttempt(user.id, ip);

		let authorizationUrl: string;
		try {
			const started = await startBankAuthorization(
				{
					userId: user.id,
					provider: PROVIDER,
					// Ignored in renewal mode — the bank comes from the stored connection.
					aspspName: '',
					aspspCountry: '',
					origin: url.origin,
					renewConnectionId: connectionId
				},
				{ env }
			);
			authorizationUrl = started.authorizationUrl;
		} catch (caught) {
			return bankSyncRefused(caught);
		}
		// Outside the try block: a thrown redirect must never be swallowed by the catch. The bank's page
		// is another origin, which SvelteKit 3 refuses unless allowed; the URL is the provider's reply,
		// never the member's input, and `true` still refuses `javascript:` and `data:` (#1336).
		redirect(303, authorizationUrl, { external: true });
	},

	sync: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const connectionId = normalizeId(getFormValue(formData, 'connectionId'));
		if (!connectionId) return fail(400, { error: m.bank_connections_error_generic() });

		try {
			// force stays false even for this user-initiated action: the 6h throttle is the
			// PSD2 unattended-call budget (~4/day) and the primary protection of it.
			const result = await syncBankConnection({ userId: user.id, connectionId }, { env });
			switch (result.outcome) {
				case 'synced':
					return {
						success: m.bank_connections_sync_success({
							imported: String(result.importedRows),
							duplicates: String(result.duplicateRows)
						}),
						notAdded: leftOutOfSync(result)
					};
				case 'throttled':
					// Informational for the member, and still a refused repeat, so logged like the
					// limiter's refusals (#250 L4b): the connection's own interval was the full counter.
					logWorkRateLimited('BANK_SYNC', { counter: 'subject' }, user.id);
					return fail(429, { warning: m.bank_connections_sync_throttled() });
				case 'consent_expired':
					return fail(409, { error: m.bank_connections_sync_consent_expired() });
				case 'unavailable':
					return fail(409, { error: m.bank_connections_sync_unavailable() });
				case 'window_refused':
					// The bank refuses the history asked for, even the default: waiting never helps,
					// lowering the setting does. The sentence names it.
					return fail(502, { error: m.bank_connections_sync_window_refused() });
				case 'error':
					return fail(502, { error: m.bank_connections_sync_error() });
			}
		} catch (caught) {
			return bankSyncRefused(caught);
		}
	},

	delete: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const connectionId = normalizeId(getFormValue(formData, 'connectionId'));
		if (!connectionId) return fail(400, { error: m.bank_connections_error_generic() });

		const deleted = await deleteBankConnection(user.id, connectionId);
		if (!deleted) {
			logReferenceRefused(user.id, 'bank_connection');
			return fail(404, { error: m.bank_connections_error_generic() });
		}
		logSensitiveDelete(user.id, 'delete_bank_connection');
		return { success: m.bank_connections_deleted_success() };
	},

	/**
	 * Explicit net worth link for one bank-sync bucket — server foundation only, no UI yet
	 * (bank-sync step "net worth link", points 1-3). Three modes, never automatic:
	 * - `existing`: link to an already-owned, linkable NetWorthAccount (netWorthAccountId).
	 * - `create`: create a new NetWorthAccount (same fields as /net-worth's form) then link it.
	 * - `none`: clear the bucket's link.
	 * All ownership/type/D4 (no two synced buckets on one NetWorthAccount) validation lives
	 * in linkBankAccountToNetWorth — this action only parses the form and delegates.
	 */
	linkAccount: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		const accountId = normalizeId(getFormValue(formData, 'accountId'));
		if (!accountId) return fail(400, { error: m.bank_connections_error_generic() });

		const mode = getFormValue(formData, 'mode');
		try {
			if (mode === 'none') {
				await linkBankAccountToNetWorth(user.id, accountId, null);
			} else if (mode === 'existing') {
				const netWorthAccountId = normalizeId(getFormValue(formData, 'netWorthAccountId'));
				if (!netWorthAccountId) return fail(400, { error: m.bank_connections_error_generic() });
				await linkBankAccountToNetWorth(user.id, accountId, netWorthAccountId);
			} else if (mode === 'create') {
				const created = await createNetWorthAccount(user.id, {
					name: getFormValue(formData, 'name'),
					type: getFormValue(formData, 'type'),
					balance: getFormValue(formData, 'balance'),
					asOfDate: getFormValue(formData, 'asOfDate') || undefined
				});
				// Before the link, which can refuse the posted account with this one already stored.
				logSensitiveCreate(user.id, 'create_net_worth_account');
				await linkBankAccountToNetWorth(user.id, accountId, created.id);
			} else {
				return fail(400, { error: m.bank_connections_error_generic() });
			}
		} catch (caught) {
			const { status, message } = actionFailure(caught);
			return fail(status, { error: message });
		}

		return { success: m.net_worth_success_updated() };
	}
};

/** What a sync left out: one warning per reason, its lines and what to do about them. */
function leftOutOfSync({
	otherCurrency = [],
	skippedAccounts = []
}: Extract<SyncOutcome, { outcome: 'synced' }>): { lines: string[]; help: string }[] {
	return [
		{
			// #695: rows the bank declared in another currency than their account's, never written. The
			// code is off the ISO 4217 grammar the connector enforced. #1502: one per account and currency.
			lines: otherCurrency.map(({ currency, account, accountName, rows }) =>
				m.bank_connections_sync_other_currency({
					name: accountName,
					rows: String(rows),
					currency,
					account
				})
			),
			help: m.bank_connections_sync_other_currency_next()
		},
		{
			// #1996: accounts the member did not agree to at the last consent.
			lines: skippedAccounts.map((name) => m.bank_connections_sync_account_left_out({ name })),
			help: m.bank_connections_sync_account_left_out_next()
		}
	].filter(({ lines }) => lines.length > 0);
}

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value.trim() : '';
}

/** The answer to an error caught while talking to the bank provider. */
function bankSyncRefused(caught: unknown) {
	if (caught instanceof BankSyncError) return fail(400, { error: mapBankSyncError(caught) });
	const { status, message } = actionFailure(caught);
	switch (recogniseBankListFailure(caught)) {
		case 'not_configured':
			return fail(status, { error: m.bank_connections_banks_not_configured() });
		case 'provider_error':
			return fail(status, { error: m.bank_connections_banks_provider_error() });
		default:
			return fail(status, { error: message });
	}
}

function mapBankSyncError(caught: BankSyncError): string {
	switch (caught.code) {
		case 'disabled':
			return m.bank_connections_disabled_notice();
		case 'redirect_not_allowed':
			return m.bank_connections_error_redirect();
		case 'unknown_bank':
			return m.bank_connections_error_unknown_bank();
		case 'invalid_state':
		case 'authorization_failed':
			return m.bank_connections_error_authorization();
		default:
			return m.bank_connections_error_generic();
	}
}

/** Maps the callback's machine error code (query param) to a display message. */
function mapCallbackError(code: string | null): string | null {
	if (!code) return null;
	switch (code) {
		case 'cancelled':
			return m.bank_connections_error_cancelled();
		case 'invalid_state':
		case 'authorization_failed':
			return m.bank_connections_error_authorization();
		case 'disabled':
			return m.bank_connections_disabled_notice();
		case 'failed':
			return m.error_generic_description();
		default:
			return m.bank_connections_error_generic();
	}
}
