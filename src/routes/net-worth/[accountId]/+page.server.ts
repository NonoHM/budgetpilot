import { requireUser } from '$lib/server/auth';
import { error } from '@sveltejs/kit';
import { readNetWorthAccounts } from '$lib/server/net-worth/service';
// MOCK: terms are a constant until the migration.
export const _MOCK = { paymentCents: 110920, ratePpm: 30000, firstDueDate: '2026-01-05' };
export const load = async ({ locals, params }) => {
	const user = requireUser(locals.user);
	const account = (await readNetWorthAccounts(user.id)).find((a) => a.id === params.accountId);
	if (!account) throw error(404);
	return { account, terms: _MOCK, balanceDate: '2026-11-12', today: '2026-12-29' };
};
