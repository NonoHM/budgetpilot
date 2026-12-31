import { error, json } from '@sveltejs/kit';
import { denominationOf } from '$lib/domain/currencies';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { fetchExchange } from '$lib/server/money/exchange';
import { positionsCurrency } from '$lib/server/net-worth/positions';
import type { RequestHandler } from './$types';

/** Today's rates for a price typed in another currency (#1460), or the currency that has none. */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const user = requireUser(locals.user);
	const asked = denominationOf(url.searchParams.get('currency') ?? '');
	if (!asked) throw error(400, m.money_error_currency_not_listed());
	const account = await positionsCurrency(user.id, params.accountId);
	// The account's own needs none, and says so.
	if (asked.currency === account.currency) throw error(400, m.money_error_currency_not_listed());
	return json(await fetchExchange(user.id, asked.currency, account));
};
