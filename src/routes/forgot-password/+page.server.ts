import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { validateEmail } from '$lib/server/auth';
import { resetMail, sendResetLink } from '$lib/server/auth/passwordReset';
import { claimPasswordReset } from '$lib/server/auth/rateLimit';
import { logRateLimited } from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ available: resetMail() !== null });

export const actions: Actions = {
	default: async ({ getClientAddress, request }) => {
		if (!resetMail()) return fail(400, { error: m.forgot_password_unavailable() });
		const typed = (await request.formData()).get('email');
		const email = validateEmail(typeof typed === 'string' ? typed : '');
		if (!email) return fail(400, { error: m.register_error_invalid_email() });

		const ip = resolveClientAddress({ getClientAddress, request });
		const trip = await claimPasswordReset(email, ip);
		if (trip) {
			logRateLimited('PASSWORD_RESET', trip, ip);
			return fail(429, { error: m.forgot_password_too_many() });
		}
		// Whether an account uses the address is looked up after the answer, which never depends on it.
		sendResetLink(email, getLocale(), ip);
		return { sentTo: email };
	}
};
