import { json } from '@sveltejs/kit';
import { CRYPTO_SOURCE, isPriceCode, PRICE_SOURCE_NAMES } from '$lib/domain/priceSources';
import * as m from '$lib/paraglide/messages';
import { getFormValue } from '$lib/server/net-worth/accountForm';
import { requireUser } from '$lib/server/auth';
import { claimPriceLookup } from '$lib/server/auth/rateLimit';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { positionsCurrency } from '$lib/server/net-worth/positions';
import { activeSources, findListings, readQuote } from '$lib/server/prices/sources';
import type { RequestHandler } from './$types';

/**
 * The securities a code or an ISIN names, or the last price of the one picked (#1955). The text is
 * sent to the source as it is, so only a code passes; the account is there to be the member's own,
 * and nothing of it is sent. Posted, since an address is written in the logs of every proxy on the
 * way, and a code says what a member holds.
 */
export const POST: RequestHandler = async ({ getClientAddress, locals, params, request }) => {
	const user = requireUser(locals.user);
	await positionsCurrency(user.id, params.accountId);
	const sources = activeSources();
	const form = await request.formData();
	if (sources.length === 0) return json({ error: m.price_error_off() });
	// The window names the source its code goes to: never another one, turned on since.
	const source = sources.find((on) => on === getFormValue(form, 'source'));
	if (!source) return json({ error: m.price_error_changed() });
	const picked = form.has('code');
	const code = getFormValue(form, picked ? 'code' : 'q').trim();
	if (!isPriceCode(code)) {
		return json({
			error: source === CRYPTO_SOURCE ? m.price_error_code_crypto() : m.price_error_code()
		});
	}

	const trip = await claimPriceLookup(user.id, resolveClientAddress({ getClientAddress, request }));
	if (trip) {
		logWorkRateLimited('PRICE_LOOKUP', trip, user.id);
		return json({ error: m.price_error_rate_limit() });
	}
	const answer = await (picked ? readQuote(source, code) : findListings(source, code));
	const name = PRICE_SOURCE_NAMES[source];
	if ('down' in answer) {
		if (answer.down === 'limit') return json({ error: m.price_error_limit({ source: name }) });
		if (answer.down === 'refused') return json({ error: m.price_error_refused({ source: name }) });
		return json({ error: m.price_error_down({ source: name }) });
	}
	if ('issue' in answer) {
		return json({
			error:
				answer.issue === 'currency'
					? m.price_error_currency()
					: m.price_error_none({ source: name })
		});
	}
	if ('listings' in answer && answer.listings.length === 0) {
		return json({ error: m.price_error_none({ source: name }) });
	}
	return json(answer);
};
