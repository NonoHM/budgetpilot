import { fail, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { sendSecurityNotice } from '$lib/server/auth/securityNotice';
import {
	createSession,
	signInFactorsStillCurrent,
	redirectAfterSignIn,
	secondFactorUrl,
	SESSION_COOKIE,
	sessionEndedByInactivity,
	SignInSuperseded,
	validateEmail,
	verifyPasswordTimingSafe
} from '$lib/server/auth';
import { createMfaChallenge } from '$lib/server/auth/mfaChallenge';
import { isSelfRegistrationOpen } from '$lib/server/auth/registration';
import { claimLoginAttempt, settleAttempt } from '$lib/server/auth/rateLimit';
import { refuseSignIn } from '$lib/server/auth/signInRefusal';
import {
	isTemporaryPasswordEnded,
	TemporaryPasswordEnded
} from '$lib/server/auth/temporaryPassword';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import {
	logRateLimited,
	logSecondFactorRequired,
	logSignInSucceeded
} from '$lib/server/logging/authn';
import { ensureDefaultCategoriesSeeded } from '$lib/server/categories/defaults';
import { ensureDefaultRulesSeeded } from '$lib/server/categorization/defaultRules';
import { prisma } from '$lib/server/db';
import type { PageServerLoad } from './$types';

/**
 * Notices this screen will show, ALLOWLISTED rather than reflected. The parameter selects a
 * catalogue message; its value is never rendered. A reflected query parameter above a real
 * password field is how a phishing link puts its own sentence on a page the visitor trusts, and
 * "it is only ever set by our own redirect" is a fact about our links, not about the ones a
 * visitor clicks.
 */
const NOTICES = ['registration_closed', 'bank_consent_kept', 'password_reset'] as const;
type Notice = (typeof NOTICES)[number];

export const load: PageServerLoad = async ({ cookies, locals, url }) => {
	if (locals.user) redirectAfterSignIn(url);
	const requested = url.searchParams.get('notice');
	return {
		canRegister: await isSelfRegistrationOpen(),
		notice: NOTICES.includes(requested as Notice) ? (requested as Notice) : null,
		// Why this visitor is signed out, when it is inactivity (#221). Read from the cookie the
		// browser still holds (`handleAuth` leaves it in place), never from the URL, so no link can
		// put this sentence on the page.
		signedOutIdle: await sessionEndedByInactivity(cookies.get(SESSION_COOKIE))
	};
};

export const actions: Actions = {
	default: async ({ cookies, getClientAddress, request, setHeaders, url }) => {
		const formData = await request.formData();
		const rawEmail = getFormValue(formData, 'email');
		const email = validateEmail(rawEmail);
		const password = getFormValue(formData, 'password');
		const invalid = () => fail(400, { error: m.login_error_invalid_credentials() });
		const tooManyAttempts = () => fail(400, { error: m.login_error_too_many_attempts() });

		if (!email || !password) return invalid();

		const ip = resolveClientAddress({ getClientAddress, request });
		// Read before the account is looked up, so a known and an unknown address do the same work.
		const origin = requestOrigin({ getClientAddress, request });
		const attempt = await claimLoginAttempt(email, ip);
		if ('trip' in attempt) {
			logRateLimited('LOGIN', attempt.trip, ip);
			return tooManyAttempts();
		}
		// Kept only when the password was answered as wrong; every other exit, the redirects included,
		// releases it (`claimLoginAttempt`).
		let passwordWrong = false;
		try {
			const found = await prisma.user.findUnique({
				where: { email },
				select: {
					id: true,
					email: true,
					passwordHash: true,
					totpEnabled: true,
					forcePasswordChange: true,
					temporaryPasswordExpiresAt: true,
					suspendedAt: true
				}
			});
			// The counter above is keyed on the posted bytes, and MySQL's `utf8mb4_unicode_ci` also
			// resolves accented and otherwise collation-equal spellings, each with a counter of its own
			// (F5). Every stored email is `normalizeEmail` of what was registered, so only those exact
			// bytes may sign in: any other spelling is an unknown account, and the only per-email counter
			// guarding a guess that can succeed is the stored spelling's.
			const user = found?.email === email ? found : null;

			const passwordOk = await verifyPasswordTimingSafe(password, user?.passwordHash);
			// Suspended, the right password is answered as a wrong one, before anything else is said.
			if (!user || !passwordOk || user.suspendedAt) {
				passwordWrong = true;
				refuseSignIn(
					setHeaders,
					ip,
					origin,
					user
						? {
								step: 'password',
								reason: passwordOk ? 'suspended' : 'wrong_password',
								userId: user.id
							}
						: { step: 'password', reason: 'unknown_account' }
				);
				return invalid();
			}

			// Said only to whoever typed the right one. No guess, so the limiter does not count it.
			const ended = () => {
				refuseSignIn(setHeaders, ip, origin, {
					step: 'password',
					reason: 'temporary_password_ended',
					userId: user.id
				});
				return fail(400, { error: m.login_error_temporary_password_ended() });
			};
			if (isTemporaryPasswordEnded(user)) return ended();

			// What the comparison proved is written only while it still holds (#923, #949): a password
			// changed while bcrypt ran is the old password, refused as any wrong one is, and two-factor
			// turned on or off meanwhile means this step is no longer the one the account asks for.
			const read = { passwordHash: user.passwordHash, totpEnabled: user.totpEnabled };
			let newBrowser: boolean;
			try {
				if (read.totpEnabled) {
					await createMfaChallenge(user.id, read, cookies);
					logSecondFactorRequired(ip, user.id);
					throw redirect(303, secondFactorUrl(url));
				}

				await ensureDefaultCategoriesSeeded(user.id);
				await ensureDefaultRulesSeeded(user.id);
				({ newBrowser } = await createSession(user.id, cookies, origin, (tx) =>
					signInFactorsStillCurrent(tx, user.id, read)
				));
			} catch (caught) {
				if (caught instanceof TemporaryPasswordEnded) return ended();
				if (!(caught instanceof SignInSuperseded)) throw caught;
				passwordWrong = true;
				refuseSignIn(setHeaders, ip, origin, {
					step: 'password',
					reason: 'superseded',
					userId: user.id
				});
				return invalid();
			}
			logSignInSucceeded(ip, user.id, 'password');
			if (newBrowser) {
				sendSecurityNotice({ to: user.email, kind: 'sign_in', locale: getLocale(), origin });
			}
			redirectAfterSignIn(url);
		} finally {
			await settleAttempt(attempt.claim, passwordWrong);
		}
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}
