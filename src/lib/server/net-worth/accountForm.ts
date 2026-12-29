import { fail, isHttpError, type RequestEvent } from '@sveltejs/kit';
import { isLinkableNetWorthAccountType, isNetWorthAccountType } from '$lib/domain/netWorth';
import type { LoanEntry } from '$lib/domain/loanTracking';
import type { PlanEntry } from '$lib/domain/payoffPlan';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { userFacingErrorMessage } from '$lib/server/errors';
import {
	getManualAccountNetWorthLink,
	setManualAccountNetWorthLink,
	updateNetWorthAccount
} from './service';

/** The net worth account form, read the same way on each page that shows it (#191). */

export function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

/** Undefined when the section was never opened: what is stored then stays. */
export function repaymentEntryOf(formData: FormData): { loan?: LoanEntry; plan?: PlanEntry } {
	const payment = getFormValue(formData, 'loanPayment');
	if (formData.has('planFix')) {
		const fix = getFormValue(formData, 'planFix') === 'end' ? 'end' : 'amount';
		const end = getFormValue(formData, 'planEnd');
		return { plan: { fix, payment, end, rate: getFormValue(formData, 'loanRate') } };
	}
	if (!formData.has('loanPayment')) return {};
	const loan: LoanEntry = {
		payment,
		know: getFormValue(formData, 'loanKnow') === 'rate' ? 'rate' : 'end',
		end: getFormValue(formData, 'loanEnd'),
		rate: getFormValue(formData, 'loanRate'),
		next: getFormValue(formData, 'loanNext')
	};
	return { loan };
}

/**
 * The client only shows the toggle for linkable types (see LINKABLE_NET_WORTH_ACCOUNT_TYPES),
 * but a forged submission could still send `connectToTransactions=true` alongside a
 * non-linkable type (real_estate, other) — re-validated server-side rather than trusted.
 */
export function shouldConnectToTransactions(formData: FormData, type: string): boolean {
	if (getFormValue(formData, 'connectToTransactions') !== 'true') return false;
	return isNetWorthAccountType(type) && isLinkableNetWorthAccountType(type);
}

export function getErrorMessage(caught: unknown): string {
	// See the note in budgets/+page.server.ts: this was the same hardcoded French literal.
	return userFacingErrorMessage(caught, m.net_worth_error_generic());
}

export function getErrorStatus(caught: unknown): number {
	return isHttpError(caught) ? caught.status : 400;
}

/** The `update` action of `/net-worth` and of a loan's own page. */
export async function updateAccountAction({
	locals,
	request
}: Pick<RequestEvent, 'locals' | 'request'>) {
	const user = requireUser(locals.user);
	const formData = await request.formData();
	const accountId = getFormValue(formData, 'id');
	const type = getFormValue(formData, 'type');
	const connectToTransactions = shouldConnectToTransactions(formData, type);

	try {
		await updateNetWorthAccount(user.id, accountId, {
			name: getFormValue(formData, 'name'),
			type,
			balance: getFormValue(formData, 'balance'),
			asOfDate: getFormValue(formData, 'asOfDate') || undefined,
			...repaymentEntryOf(formData),
			shownOn: getFormValue(formData, 'shownOn') || undefined
		});

		const currentLink = await getManualAccountNetWorthLink(user.id);
		if (connectToTransactions) {
			await setManualAccountNetWorthLink(user.id, accountId);
		} else if (currentLink === accountId) {
			await setManualAccountNetWorthLink(user.id, null);
		}
	} catch (caught) {
		return fail(getErrorStatus(caught), { error: getErrorMessage(caught) });
	}

	return { success: m.net_worth_success_updated() };
}
