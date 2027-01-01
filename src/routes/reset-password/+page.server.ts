import { fail, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { hashPassword, verifyPassword } from '$lib/server/auth';
import { readResetLink, resetPassword } from '$lib/server/auth/passwordReset';
import {
	newPasswordMinLength,
	passwordRefusalMessage,
	refuseNewPassword
} from '$lib/server/auth/passwordPolicy';
import { claimPasswordChange, forgetFailedSignIns } from '$lib/server/auth/rateLimit';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { sendSecurityNotice } from '$lib/server/auth/securityNotice';
import { isTransientWriteConflict, withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import {
	logAccessTokensRevoked,
	logPasswordResetByMail,
	logRateLimited
} from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { PageServerLoad } from './$types';

/**
 * The token is in the address after `#`, which a browser never sends: it reaches the server in the
 * body of these two forms only, so no log, proxy or referrer holds it (ASVS v5.0.0-14.2.1). Opening
 * the page spends nothing, since some mail filters open every link.
 */
export const load: PageServerLoad = () => ({ passwordMinLength: newPasswordMinLength() });

const ended = () => fail(400, { ended: true });

export const actions: Actions = {
	/** Whether the link still works, said before a password is typed for nothing. */
	check: async ({ request }) => {
		const account = await readResetLink(getFormValue(await request.formData(), 'token'));
		return account ? { email: account.email } : ended();
	},
	reset: async ({ getClientAddress, request }) => {
		const formData = await request.formData();
		const newPassword = getFormValue(formData, 'newPassword');
		const account = await readResetLink(getFormValue(formData, 'token'));
		if (!account) return ended();
		if (newPassword !== getFormValue(formData, 'confirmPassword')) {
			return fail(400, { error: m.settings_password_mismatch() });
		}

		const ip = resolveClientAddress({ getClientAddress, request });
		const trip = await claimPasswordChange(`reset:${account.id}`, ip);
		if (trip) {
			logRateLimited('PASSWORD_CHANGE', trip, ip, account.id);
			return fail(429, { error: m.forgot_password_too_many() });
		}
		const refusal = refuseNewPassword(newPassword, account);
		if (refusal) return fail(400, { error: passwordRefusalMessage(refusal) });
		// As on the forced change: whoever passed on the temporary one would keep it (v5.0.0-6.4.1).
		if (account.forcePasswordChange && (await verifyPassword(newPassword, account.passwordHash))) {
			return fail(400, { error: m.password_error_temporary() });
		}

		const newPasswordHash = await hashPassword(newPassword);
		const origin = requestOrigin({ getClientAddress, request });
		const tokens = await withConcurrentWriteRetry(
			() => prisma.$transaction((tx) => resetPassword(tx, account, newPasswordHash, origin)),
			isTransientWriteConflict
		);
		if (tokens === null) return ended();
		logPasswordResetByMail(ip, account.id);
		logAccessTokensRevoked(account.id, 'password_reset_by_mail', tokens);
		sendSecurityNotice({
			to: account.email,
			kind: 'password_reset_by_mail',
			locale: getLocale(),
			origin
		});
		await forgetFailedSignIns(account.email);

		// Signing in is a step of its own, which asks for the second factor where there is one.
		throw redirect(303, '/login?notice=password_reset');
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}
