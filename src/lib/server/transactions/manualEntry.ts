import { fail, type RequestEvent } from '@sveltejs/kit';
import { isFlowDirection, signedByDirection } from '$lib/domain/forecast';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { createManualTransaction } from '$lib/server/budget/dashboard';
import { userFacingErrorMessage } from '$lib/server/errors';
import { logSensitiveCreate } from '$lib/server/logging/data';

/** The `createTransaction` action of each page that holds `AddTransactionDialog`. */
export async function createTransaction({
	locals,
	request
}: Pick<RequestEvent, 'locals' | 'request'>) {
	const user = requireUser(locals.user);
	const formData = await request.formData();
	const text = (key: string) => {
		const value = formData.get(key);
		return typeof value === 'string' ? value : '';
	};

	// No type, no write: an amount alone would be stored as income.
	const direction = text('direction');
	if (!isFlowDirection(direction)) {
		return fail(400, { createTransactionError: m.scheduled_error_choice() });
	}
	const amount = signedByDirection(direction, text('amount'));
	if (amount === null) {
		return fail(400, { createTransactionError: m.dashboard_error_amount_signed() });
	}

	try {
		const entry = {
			date: text('date'),
			label: text('label'),
			amount,
			category: text('category'),
			note: text('note')
		};
		const formKey = text('formKey') || undefined;
		const { added } = await createManualTransaction(user.id, entry, formKey);
		if (added) logSensitiveCreate(user.id, 'create_transaction');
	} catch (caught) {
		return fail(400, {
			createTransactionError: userFacingErrorMessage(caught, m.dashboard_error_generic())
		});
	}

	return { createTransactionSuccess: true };
}
