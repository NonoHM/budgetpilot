import { error, fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { money, toInputValue } from '$lib/domain/money';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { requireUser } from '$lib/server/auth';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { totalsCurrency } from '$lib/server/money/totalsCurrency';
import {
	getErrorMessage,
	getErrorStatus,
	getFormValue,
	updateAccountAction
} from '$lib/server/net-worth/accountForm';
import {
	changePositions,
	readPositions,
	type PositionChange
} from '$lib/server/net-worth/positions';
import { activeSource } from '$lib/server/prices/sources';
import { getManualAccountNetWorthLink, readNetWorthAccounts } from '$lib/server/net-worth/service';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

/**
 * How a debt is repaid (#191): a loan's schedule, or a plan and whether it is kept. For an
 * investment, what it holds (#1460), unless a bank already states its balance.
 */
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
	const { debt, plan } = account;
	const holds = account.type === 'investment' && (account.hasPositions || !account.synced);
	if (!debt?.terms && !plan && !holds) throw redirect(303, resolve('/net-worth'));

	return {
		account: {
			...account,
			balanceEuros: toInputValue(
				money(account.balanceCents, account.currency, account.exponent),
				getLocale()
			)
		},
		loan: debt?.terms
			? { terms: debt.terms, from: { balanceCents: debt.balanceCents, day: debt.since } }
			: null,
		plan,
		holdings: holds ? await readPositions(user.id, account.id) : null,
		priceSource: holds ? activeSource() : null,
		today: now.toISOString().slice(0, 10),
		base,
		connected: linked === account.id
	};
};

/** One window over the positions. Each posts the cash it showed and the state it was opened on. */
const changing =
	(read: (formData: FormData) => PositionChange) =>
	async ({ locals, params, request }: RequestEvent) => {
		const user = requireUser(locals.user);
		const formData = await request.formData();
		try {
			await changePositions(
				user.id,
				params.accountId,
				{
					change: read(formData),
					cash: getFormValue(formData, 'cash'),
					seen: getFormValue(formData, 'seen'),
					worth: formData.has('worth') ? getFormValue(formData, 'worth') : null
				},
				getLocale()
			);
		} catch (caught) {
			return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
		}
		return { success: m.net_worth_success_updated() };
	};

/** The fields of the prices window: one per position, named for it. */
const PRICE_FIELD = 'price:';

/** The code a price was read by. The source is the one in force, and the window says which it saw. */
function readFound(formData: FormData): Extract<PositionChange, { kind: 'save' }>['found'] {
	if (!formData.has('code')) return null;
	const code = getFormValue(formData, 'code');
	if (!code) return 'none';
	const source = activeSource();
	if (!source || source !== getFormValue(formData, 'source')) {
		throw error(409, m.price_error_changed());
	}
	return { source, code, day: getFormValue(formData, 'day') };
}

export const actions: Actions = {
	update: updateAccountAction,
	savePosition: changing((formData) => ({
		kind: 'save',
		id: getFormValue(formData, 'id') || null,
		name: getFormValue(formData, 'name'),
		quantity: getFormValue(formData, 'quantity'),
		price: getFormValue(formData, 'price'),
		currency: getFormValue(formData, 'currency') || null,
		reprice: formData.has('reprice'),
		paid: formData.has('paid') ? getFormValue(formData, 'paid') : null,
		found: readFound(formData)
	})),
	updatePrices: changing((formData) => ({
		kind: 'prices',
		prices: [...formData.keys()]
			.filter((key) => key.startsWith(PRICE_FIELD))
			.map((key) => ({ id: key.slice(PRICE_FIELD.length), price: getFormValue(formData, key) }))
	})),
	removePosition: changing((formData) => ({ kind: 'remove', id: getFormValue(formData, 'id') }))
};
