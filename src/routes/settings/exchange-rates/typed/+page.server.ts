import type { Actions } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { typedRatesPage } from '$lib/server/money/memberRates';
import { removeRate, restoreRate } from '$lib/server/money/rateActions';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = requireUser(locals.user);
	const { rates, paging, currencies } = await typedRatesPage(
		user.id,
		// Anything else in the address stands for no filter.
		/^[A-Z]{3}$/.exec(url.searchParams.get('currency') ?? '')?.[0] ?? null,
		url.searchParams.get('page')
	);
	return {
		rates: rates.map((rate) => ({ ...rate, date: rate.date.toISOString().slice(0, 10) })),
		paging,
		currencies
	};
};

export const actions: Actions = { removeRate, restoreRate };
