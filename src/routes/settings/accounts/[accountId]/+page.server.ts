import { error, fail, type Actions } from '@sveltejs/kit';
import { formatShortDate } from '$lib/domain/dateFormat';
import { money, toInputValue } from '$lib/domain/money';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import {
	adjustGap,
	readReconciliation,
	startOver,
	stateBalance,
	type Reconciliation,
	type StatementRefusal
} from '$lib/server/accounts/reconciliation';
import { requireUser } from '$lib/server/auth';
import type { PageServerLoad } from './$types';

async function readAccount(userId: string, accountId: string): Promise<Reconciliation> {
	const account = await readReconciliation({ userId, accountId });
	if (!account) notFound();
	return account;
}

function notFound(): never {
	error(404, m.accounts_error_not_found()); // authz-exempt: logged in accounts/reconciliation.ts
}

export const load: PageServerLoad = async ({ locals, params, url }) => {
	const user = requireUser(locals.user);
	return {
		fromNetWorth: url.searchParams.get('from') === 'net-worth',
		today: new Date().toISOString().slice(0, 10),
		account: await readAccount(user.id, params.accountId)
	};
};

const field = (form: FormData, key: string) => {
	const value = form.get(key);
	return typeof value === 'string' ? value.trim() : '';
};

function refusalSentence(
	reason: Exclude<StatementRefusal, 'not-found'>,
	account: Reconciliation
): string {
	switch (reason) {
		case 'date':
			return m.statement_error_date();
		case 'date-future':
			return m.statement_error_date_future();
		case 'date-before-last':
			return account.last
				? m.statement_error_date_before_last({
						date: formatShortDate(account.last.date, getLocale())
					})
				: m.statement_error_conflict();
		case 'balance':
			return m.statement_error_balance({
				example: toInputValue(money(123_456, account.currency, account.exponent), getLocale())
			});
		case 'other-currency':
			return m.statement_error_other_currency();
		case 'not-adjustable':
			return m.statement_error_not_adjustable();
		case 'conflict':
			return m.statement_error_conflict();
	}
}

async function refuse(
	userId: string,
	accountId: string,
	reason: StatementRefusal,
	values: { date: string; balance: string }
) {
	if (reason === 'not-found') notFound();
	const account = await readAccount(userId, accountId);
	return fail(400, { error: refusalSentence(reason, account), refused: reason, values });
}

/** The difference shown, posted back in minor units. Null for anything else, which matches none. */
function parseDifference(value: string): number | null {
	const cents = /^-?\d+$/.test(value) ? Number(value) : NaN;
	return Number.isSafeInteger(cents) ? cents : null;
}

export const actions: Actions = {
	compare: async ({ locals, params, request }) => {
		const user = requireUser(locals.user);
		const accountId = params.accountId as string;
		const form = await request.formData();
		const values = { date: field(form, 'date'), balance: field(form, 'balance') };

		const result = await stateBalance({ userId: user.id, accountId, ...values });
		switch (result.status) {
			case 'started':
				return { success: m.statement_started() };
			case 'matched':
				return { success: m.statement_matched() };
			case 'gap':
				return { gap: result, values };
			case 'refused':
				return refuse(user.id, accountId, result.reason, values);
		}
	},

	adjust: async ({ locals, params, request }) => {
		const user = requireUser(locals.user);
		const accountId = params.accountId as string;
		const form = await request.formData();
		const values = { date: field(form, 'date'), balance: field(form, 'balance') };

		const result = await adjustGap({
			userId: user.id,
			accountId,
			...values,
			differenceCents: parseDifference(field(form, 'difference')),
			label: m.statement_adjustment_label(),
			removeId: field(form, 'remove') || null
		});
		switch (result.status) {
			case 'adjusted':
				return { success: m.statement_adjusted(), adjustmentId: result.transactionId };
			case 'removed':
				return { success: m.statement_adjustment_removed() };
			case 'matched':
				return { success: m.statement_matched() };
			case 'refused':
				return refuse(user.id, accountId, result.reason, values);
		}
	},

	clear: async ({ locals, params }) => {
		const user = requireUser(locals.user);
		if (!(await startOver({ userId: user.id, accountId: params.accountId as string }))) notFound();
		return { success: m.statement_cleared() };
	}
};
