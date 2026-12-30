import { fail, type RequestEvent } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { normalizeId } from '$lib/server/transactions/where';
import { removeMemberRate, restoreMemberRate } from './memberRates';
import { todayUtc } from './conversion';

/** « Remove » beside a typed rate, on the rates screen and on the page that lists them all. */
export async function removeRate({ locals, request }: RequestEvent) {
	const user = requireUser(locals.user);
	const posted = (await request.formData()).get('id');
	const id = normalizeId(typeof posted === 'string' ? posted.trim() : '');
	const removed = id ? await removeMemberRate(user.id, id) : null;
	if (!removed) {
		if (id) logReferenceRefused(user.id, 'member_rate');
		return fail(404, { removeError: m.rates_error_not_found() });
	}
	logSensitiveDelete(user.id, 'delete_member_rate');
	const { currency, date, rate } = removed;
	return { removed: { currency, date: date.toISOString().slice(0, 10), rate } };
}

/** « Undo » after « Remove »: sent twice it changes nothing more, and a rate typed since stays. */
export async function restoreRate({ locals, request }: RequestEvent) {
	const user = requireUser(locals.user);
	const form = await request.formData();
	const field = (name: string) => String(form.get(name) ?? '');
	const input = { currency: field('currency'), date: field('date'), rate: field('rate') };
	const result = await restoreMemberRate(user.id, input, todayUtc());
	if (result === 'taken') return fail(409, { removeError: m.rates_restore_taken() });
	if (result !== 'saved') return fail(400, { removeError: m.rates_restore_failed() });
	return { restored: input };
}
