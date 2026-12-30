import { fail, redirect, type Actions } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import { countLiveAccessTokens } from '$lib/server/auth/accessTokens';
import { hasOtherAlertAddress } from '$lib/server/auth/alertAddresses';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { enrolTotp, offerTotp } from '$lib/server/auth/totpEnrolment';
import { needsTwoFactorSetup } from '$lib/server/auth/twoFactorPolicy';
import { prisma } from '$lib/server/db';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { PageServerLoad } from './$types';

// #1740: where `handleAuth` holds a member the instance requires two-factor of. Judged on `locals`,
// read before the action ran: this load runs again on the answer that shows the recovery codes, and
// a redirect there would lose them.
export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	if (!needsTwoFactorSetup(user)) throw redirect(303, '/');
	return {
		offer: await offerTotp(user.email),
		endsTokens: (await countLiveAccessTokens(user.id)) > 0,
		endsAlerts: await hasOtherAlertAddress(prisma, user.id)
	};
};

export const actions: Actions = {
	default: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		if (!needsTwoFactorSetup(user)) throw redirect(303, '/');
		const result = await enrolTotp(user, await request.formData(), {
			cookies,
			ip: resolveClientAddress({ getClientAddress, request }),
			origin: requestOrigin({ getClientAddress, request })
		});
		if (!result.ok) return fail(400, { error: result.message, offer: result.retry });
		const { recoveryCodes, alertAddressErased } = result;
		return { recoveryCodes, alertAddressErased };
	}
};
