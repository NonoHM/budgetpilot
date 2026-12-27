/**
 * The dashboard address that opens the « add a transaction » dialog (#1191). Written by
 * `/transactions/new` and read by the dashboard. The installed app's shortcut names that route and
 * not this query, because the sign-in redirect keeps the path a visitor asked for and drops its
 * search (#838).
 */
const PARAM = 'add';
const VALUE = 'transaction';

export const ADD_TRANSACTION_LINK = `/?${PARAM}=${VALUE}`;

export function asksToAddTransaction(url: URL): boolean {
	return url.searchParams.get(PARAM) === VALUE;
}
