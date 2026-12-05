import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { MAX_MEMBER_RATES, readTypedRate } from '$lib/domain/exchangeRate';
import { requireUser } from '$lib/server/auth';
import { readChoiceSetting } from '$lib/server/env/readSetting';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import {
	exchangeRatesScreen,
	removeMemberRate,
	setMemberRate
} from '$lib/server/money/memberRates';
import { requestReferenceRefresh } from '$lib/server/money/referenceRates';
import { normalizeId } from '$lib/server/transactions/where';
import type { PageServerLoad } from './$types';

const todayUtc = () => {
	const now = new Date();
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
};

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	// Not awaited: a currency added since the last run gets its rates without waiting six hours
	// (1452-note-1, F5). At most one run an hour, whoever opens the page.
	requestReferenceRefresh();
	const screen = await exchangeRatesScreen(user.id, todayUtc());
	return {
		fetching: readChoiceSetting('BP_EXCHANGE_RATES') === 'ecb',
		today: todayUtc().toISOString().slice(0, 10),
		currencies: screen.currencies.map(({ currency, found, missing, waitingSince }) => ({
			currency,
			missing,
			found: found && { ...found, date: found.date.toISOString().slice(0, 10) },
			waitingSince: waitingSince?.toISOString().slice(0, 10) ?? null
		})),
		typed: screen.typed.map((rate) => ({ ...rate, date: rate.date.toISOString().slice(0, 10) }))
	};
};

const field = (form: FormData, key: string) => {
	const value = form.get(key);
	return typeof value === 'string' ? value.trim() : '';
};

export const actions: Actions = {
	setRate: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const form = await request.formData();
		const result = await setMemberRate(
			user.id,
			{
				currency: field(form, 'currency'),
				date: field(form, 'date'),
				// A French keypad offers a comma; elsewhere a comma is refused, never guessed.
				rate: readTypedRate(field(form, 'rate'), getLocale()) ?? field(form, 'rate')
			},
			todayUtc()
		);
		if (result === 'saved') return { rateSaved: true };
		const message = {
			currency: m.rates_error_currency,
			date: m.rates_error_date,
			rate: m.rates_error_rate,
			limit: () => m.rates_error_limit({ max: MAX_MEMBER_RATES })
		}[result]();
		return fail(400, { rateError: message, refused: result });
	},

	removeRate: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const id = normalizeId(field(await request.formData(), 'id'));
		if (!id || (await removeMemberRate(user.id, id)) === 'not-found') {
			if (id) logReferenceRefused(user.id, 'member_rate');
			return fail(404, { removeError: m.rates_error_not_found() });
		}
		logSensitiveDelete(user.id, 'delete_member_rate');
		return { rateRemoved: true };
	}
};
