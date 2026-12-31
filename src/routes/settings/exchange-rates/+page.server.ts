import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { denominationOf } from '$lib/domain/currencies';
import { MAX_MEMBER_RATES, readTypedRate } from '$lib/domain/exchangeRate';
import { requireUser } from '$lib/server/auth';
import { readChoiceSetting } from '$lib/server/env/readSetting';
import { exchangeRatesScreen, setMemberRate } from '$lib/server/money/memberRates';
import { todayUtc } from '$lib/server/money/conversion';
import { removeRate, restoreRate } from '$lib/server/money/rateActions';
import { requestReferenceRefresh } from '$lib/server/money/referenceRates';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const asked = denominationOf(url.searchParams.get('currency') ?? '')?.currency ?? null;
	// Not awaited: a currency added since the last run gets its rates without waiting six hours
	// (1452-note-1, F5). At most one run an hour, whoever opens the page.
	requestReferenceRefresh();
	const screen = await exchangeRatesScreen(user.id, todayUtc(), asked);
	return {
		asked,
		fetching: readChoiceSetting('BP_EXCHANGE_RATES') === 'ecb',
		today: todayUtc().toISOString().slice(0, 10),
		currencies: screen.currencies.map(({ currency, found, typedId, missing, waitingSince }) => ({
			currency,
			missing,
			typedId,
			found: found && { ...found, date: found.date.toISOString().slice(0, 10) },
			waitingSince: waitingSince?.toISOString().slice(0, 10) ?? null
		})),
		typed: screen.typed.map((rate) => ({ ...rate, date: rate.date.toISOString().slice(0, 10) })),
		total: screen.total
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

	removeRate,
	restoreRate
};
