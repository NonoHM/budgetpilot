import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { detectLoanPayment } from '$lib/server/net-worth/detectLoan';
import { readNetWorthAccounts } from '$lib/server/net-worth/service';
import type { RequestHandler } from './$types';

/** The payment offered to a new loan. Apart from the page, since it reads a year of transactions. */
export const GET: RequestHandler = async ({ locals }) => {
	const user = requireUser(locals.user);
	const accounts = await readNetWorthAccounts(user.id);
	const followed = accounts.flatMap(({ debt }) => (debt?.terms ? [debt.terms.paymentCents] : []));
	return json(await detectLoanPayment(user.id, new Set(followed)));
};
