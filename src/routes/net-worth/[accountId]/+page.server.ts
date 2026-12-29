import { error, redirect, type Actions } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { money, toInputValue } from '$lib/domain/money';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { requireUser } from '$lib/server/auth';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import { updateAccountAction } from '$lib/server/net-worth/accountForm';
import { getManualAccountNetWorthLink, readNetWorthAccounts } from '$lib/server/net-worth/service';
import type { PageServerLoad } from './$types';

/** The schedule of a loan (#191). A debt whose repayment is not tracked has none. */
export const load: PageServerLoad = async ({ locals, params }) => {
	const user = requireUser(locals.user);
	const now = new Date();
	const [accounts, base, linked] = await Promise.all([
		readNetWorthAccounts(user.id, now),
		totalsCurrency(user.id),
		getManualAccountNetWorthLink(user.id)
	]);
	const account = accounts.find(({ id }) => id === params.accountId);
	if (!account) {
		logReferenceRefused(user.id, 'net_worth_account');
		throw error(404, m.net_worth_error_not_found());
	}
	const { debt } = account;
	if (!debt?.terms) throw redirect(303, resolve('/net-worth'));

	return {
		account: {
			...account,
			balanceEuros: toInputValue(
				money(account.balanceCents, account.currency, account.exponent),
				getLocale()
			)
		},
		terms: debt.terms,
		from: { balanceCents: debt.balanceCents, day: debt.since },
		today: now.toISOString().slice(0, 10),
		base,
		connected: linked === account.id
	};
};

export const actions: Actions = { update: updateAccountAction };
