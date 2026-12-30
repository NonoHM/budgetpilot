import { fail, type RequestEvent } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { requireUser } from '$lib/server/auth';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { logSensitiveDelete } from '$lib/server/logging/data';
import { normalizeId } from '$lib/server/transactions/where';
import { removeMemberRate, setMemberRate } from './memberRates';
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

/** « Undo » after « Remove »: the same rate typed again, so sent twice it changes nothing more. */
export async function restoreRate({ locals, request }: RequestEvent) {
	const user = requireUser(locals.user);
	const form = await request.formData();
	const field = (name: string) => String(form.get(name) ?? '');
	const input = { currency: field('currency'), date: field('date'), rate: field('rate') };
	const result = await setMemberRate(user.id, input, todayUtc());
	if (result !== 'saved') return fail(400, { removeError: m.rates_restore_failed() });
	return { restored: input };
}
