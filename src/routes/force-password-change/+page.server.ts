import { fail, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { sendSecurityNotice } from '$lib/server/auth/securityNotice';
import {
	commitWithRotatedToken,
	hashPassword,
	requireUser,
	revokeSessionsOtherThan,
	verifyPassword
} from '$lib/server/auth';
import { endOtherAlerts } from '$lib/server/auth/otherAlerts';
import {
	newPasswordMinLength,
	passwordRefusalMessage,
	refuseNewPassword
} from '$lib/server/auth/passwordPolicy';
import { claimPasswordChange } from '$lib/server/auth/rateLimit';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { prisma } from '$lib/server/db';
import {
	logAccessTokensRevoked,
	logPasswordChanged,
	logRateLimited,
	logSessionsRevoked
} from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const user = requireUser(locals.user);
	if (!user.forcePasswordChange) throw redirect(303, '/');
	return {
		email: user.email,
		passwordMinLength: newPasswordMinLength(),
		alertAddressErased: await erasedByLastReset(user.id),
		reset: await lastReset(user.id)
	};
};

/** Who reset the password and when (#836): null once the activity's retention dropped it. */
const lastReset = (userId: string) =>
	prisma.securityEvent.findFirst({
		where: { userId, kind: { in: ['password_reset_by_admin', 'password_reset_on_server'] } },
		orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
		select: { kind: true, occurredAt: true }
	});

/**
 * Only a reset keeps no origin. Choosing a password, or setting alerts up again, answers it: what is
 * newer is still to say.
 */
async function erasedByLastReset(userId: string): Promise<boolean> {
	const last = await prisma.securityEvent.findFirst({
		where: {
			userId,
			OR: [
				{ kind: 'alert_address_erased', originVaries: null },
				{ kind: { in: ['password_changed', 'password_reset_by_mail', 'alert_push_enabled'] } }
			]
		},
		orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
		select: { kind: true }
	});
	return last?.kind === 'alert_address_erased';
}

export const actions: Actions = {
	default: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		if (!user.forcePasswordChange) throw redirect(303, '/');

		const formData = await request.formData();
		const newPassword = getFormValue(formData, 'newPassword');
		const confirmPassword = getFormValue(formData, 'confirmPassword');

		if (newPassword !== confirmPassword) {
			return fail(400, { passwordError: m.settings_password_mismatch() });
		}
		const ip = resolveClientAddress({ getClientAddress, request });
		const trip = await claimPasswordChange(user.sessionId, ip);
		if (trip) {
			logRateLimited('PASSWORD_CHANGE', trip, ip, user.id);
			return fail(429, { passwordError: m.settings_error_reauth_too_many() });
		}
		const refusal = refuseNewPassword(newPassword, user);
		if (refusal) return fail(400, { passwordError: passwordRefusalMessage(refusal) });

		// ASVS v5.0.0-6.4.1: an initial secret never becomes the long term password. Whoever set or
		// passed on the temporary one would keep it.
		const stored = await prisma.user.findUnique({
			where: { id: user.id },
			select: { passwordHash: true }
		});
		if (!stored || (await verifyPassword(newPassword, stored.passwordHash))) {
			return fail(400, { passwordError: m.password_error_temporary() });
		}

		const newPasswordHash = await hashPassword(newPassword);

		const origin = requestOrigin({ getClientAddress, request });

		// The same end state as `changePassword` (R3 on #841): every other session revoked and this
		// one's token replaced in the same commit, so no token that predates the new password outlives
		// it (#249). No current password is asked here; whether one should be is #880's question.
		const { count, tokens } = await commitWithRotatedToken(user, cookies, async (tx) => {
			await tx.user.update({
				where: { id: user.id },
				data: {
					passwordHash: newPasswordHash,
					forcePasswordChange: false,
					temporaryPasswordExpiresAt: null
				}
			});

			const ended = await revokeSessionsOtherThan(tx, user);
			await endOtherAlerts(tx, user.id, origin);
			await recordSecurityEvent(tx, user.id, 'password_changed', origin);
			return ended;
		});
		logPasswordChanged(user.id, 'temporary_password');
		sendSecurityNotice({
			to: user.email,
			kind: 'password_changed',
			locale: getLocale(),
			origin
		});
		logSessionsRevoked(user.id, count);
		logAccessTokensRevoked(user.id, 'other_sessions_ended', tokens);

		throw redirect(303, '/');
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}
