import { fail, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { commitWithRotatedToken, requireUser, revokeSessionsOtherThan } from '$lib/server/auth';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { prisma } from '$lib/server/db';
import { logAccessTokensRevoked, logSessionsRevoked } from '$lib/server/logging/authn';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { getFormValue } from '$lib/server/net-worth/accountForm';

/**
 * Ending a session, for the two screens that list them (#1911): the settings and the page of all of
 * them. One pair of actions, so both ask for the same proof.
 */
export const sessionActions = {
	// #253, R3 on #841: one factor (7.5.2). Without it, a stolen cookie could evict the owner from
	// every other device, and the control the owner would reach for is the one that removed them.
	revokeOtherSessions: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const origin = requestOrigin({ getClientAddress, request });
		const formData = await request.formData();

		const reauth = await reauthenticate('revokeOtherSessions', {
			user,
			ip,
			form: formData
		});
		if (!reauth.ok) return fail(400, { sessionsError: reauthRefusalMessage(reauth) });

		const { count, tokens } = await commitWithRotatedToken(
			user,
			cookies,
			async (tx) => {
				const ended = await revokeSessionsOtherThan(tx, user);
				// #1192: a row only when something was in fact ended, so the activity never claims it. A
				// token alone has a row of its own kind (#1523).
				if (ended.count > 0) await recordSecurityEvent(tx, user.id, 'other_sessions_ended', origin);
				else if (ended.tokens > 0)
					await recordSecurityEvent(tx, user.id, 'access_token_revoked', origin);
				return ended;
			},
			{ accessConfirmedUntil: reauth.accessConfirmedUntil }
		);
		logSessionsRevoked(user.id, count);
		logAccessTokensRevoked(user.id, 'other_sessions_ended', tokens);

		return {
			sessionsSuccess: m.settings_success_sessions_revoked()
		};
	},
	revokeSession: async ({ cookies, getClientAddress, locals, request }) => {
		const user = requireUser(locals.user);
		const ip = resolveClientAddress({ getClientAddress, request });
		const origin = requestOrigin({ getClientAddress, request });
		const formData = await request.formData();
		const sessionId = getFormValue(formData, 'sessionId');

		if (!sessionId) {
			return fail(400, { sessionsError: m.settings_error_session_revoke_failed() });
		}

		// Before the lookup, so a caller who has not re-authenticated learns nothing about which
		// session ids exist (#253, R3 on #841: one factor, 7.5.2).
		const reauth = await reauthenticate('revokeSession', { user, ip, form: formData });
		if (!reauth.ok) return fail(400, { sessionsError: reauthRefusalMessage(reauth) });

		// `userId` IN the where clause (R6 on #841, the revokeSession half of #830): another account's
		// session id resolves to nothing, exactly like one that does not exist. Asserted against a real
		// engine in `reauth.db-smoke.ts`.
		const target = await prisma.session.findFirst({
			where: { id: sessionId, userId: user.id },
			select: { id: true }
		});
		if (!target) {
			logReferenceRefused(user.id, 'session');
			return fail(404, { sessionsError: m.settings_error_session_revoke_failed() });
		}
		if (target.id === user.sessionId) {
			return fail(400, { sessionsError: m.settings_error_session_revoke_current() });
		}

		const count = await commitWithRotatedToken(
			user,
			cookies,
			async (tx) => {
				const { count } = await tx.session.updateMany({
					where: { id: sessionId, userId: user.id, revokedAt: null },
					data: { revokedAt: new Date() }
				});
				// #1192: an already-ended session ends nothing, so it writes no row.
				if (count > 0) await recordSecurityEvent(tx, user.id, 'session_ended', origin);
				return count;
			},
			{ accessConfirmedUntil: reauth.accessConfirmedUntil }
		);

		logSessionsRevoked(user.id, count);

		return {
			sessionsSuccess: m.settings_success_session_revoked()
		};
	}
} satisfies Actions;
