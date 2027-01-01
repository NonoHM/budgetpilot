import { fail, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { sendSecurityNotice } from '$lib/server/auth/securityNotice';
import { createSession, redirectAfterSignIn, SignInSuperseded } from '$lib/server/auth';
import {
	claimMfaChallenge,
	clearMfaChallengeCookie,
	consumeMfaChallenge,
	readMfaChallenge
} from '$lib/server/auth/mfaChallenge';
import { claimMfaAttempt, settleAttempt } from '$lib/server/auth/rateLimit';
import { refuseSignIn } from '$lib/server/auth/signInRefusal';
import {
	isTemporaryPasswordEnded,
	TemporaryPasswordEnded
} from '$lib/server/auth/temporaryPassword';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import {
	logRateLimited,
	logSecretUnreadable,
	logSignInSucceeded,
	type SignInFailure
} from '$lib/server/logging/authn';
import { consumeRecoveryCode, RECOVERY_CODE_PATTERN } from '$lib/server/auth/recoveryCodes';
import { acceptTotpCode, type TotpAcceptance } from '$lib/server/auth/totpAcceptance';
import { ensureDefaultCategoriesSeeded } from '$lib/server/categories/defaults';
import { ensureDefaultRulesSeeded } from '$lib/server/categorization/defaultRules';
import { prisma } from '$lib/server/db';
import type { PageServerLoad } from './$types';

const TOTP_CODE_PATTERN = /^[0-9]{6}$/;

export const load: PageServerLoad = async ({ cookies }) => {
	const challenge = await readMfaChallenge(cookies);
	if (!challenge) throw redirect(303, '/login');
	return {};
};

export const actions: Actions = {
	default: async ({ cookies, getClientAddress, request, setHeaders, url }) => {
		const invalid = () => fail(400, { error: m.mfa_verify_error_invalid_code() });
		const tooManyAttempts = () => fail(400, { error: m.mfa_verify_error_too_many_attempts() });

		const challenge = await readMfaChallenge(cookies);
		if (!challenge) throw redirect(303, '/login');

		const ip = resolveClientAddress({ getClientAddress, request });
		const origin = requestOrigin({ getClientAddress, request });
		const formData = await request.formData();
		const code = getFormValue(formData, 'code').trim();
		if (!code) return invalid();

		const user = await prisma.user.findUnique({
			where: { id: challenge.userId },
			select: {
				id: true,
				email: true,
				totpEnabled: true,
				totpSecretEncrypted: true,
				forcePasswordChange: true,
				temporaryPasswordExpiresAt: true
			}
		});

		if (!user || !user.totpEnabled || !user.totpSecretEncrypted) {
			// MFA was disabled in the meantime (another tab): the challenge no longer makes sense.
			await consumeMfaChallenge(challenge.id, cookies);
			throw redirect(303, '/login');
		}

		// The challenge is left to expire: without it this page sends to /login and the sentence is lost.
		const ended = () => {
			refuseSignIn(setHeaders, ip, origin, {
				step: 'second_factor',
				reason: 'temporary_password_ended',
				userId: user.id
			});
			return fail(400, { error: m.login_error_temporary_password_ended() });
		};
		// Before the code is judged, so that no recovery code is spent for nothing (#1429).
		if (isTemporaryPasswordEnded(user)) return ended();

		// An authenticator code is counted per account, a recovery code per challenge
		// (`claimMfaAttempt` says why). The claim is kept only when the code was judged wrong.
		const factor = TOTP_CODE_PATTERN.test(code) ? 'totp' : 'recovery_code';
		const attempt = await claimMfaAttempt(
			factor === 'totp' ? { factor, userId: user.id } : { factor, challengeId: challenge.id },
			ip
		);
		if ('trip' in attempt) {
			logRateLimited('MFA', attempt.trip, ip, challenge.userId);
			return tooManyAttempts();
		}
		let codeWrong = false;
		try {
			// A TOTP code is spent here, by `acceptTotpCode`, even if the sign-in then fails: see why there.
			let verdict: TotpAcceptance = 'wrong';
			// What the log says a refused code was. A string matching neither pattern still costs an
			// attempt, because the limiter counts every guess at this step.
			let refused: Extract<SignInFailure, { step: 'second_factor' }>['reason'] =
				'unrecognised_code';
			if (TOTP_CODE_PATTERN.test(code)) {
				verdict = await acceptTotpCode(user.id, user.totpSecretEncrypted, code);
				refused =
					verdict === 'reused'
						? 'reused_code'
						: verdict === 'unreadable'
							? 'unreadable_secret'
							: 'wrong_code';
				// #904: the configured key is not the one the secret was stored with. The operator's line.
				if (verdict === 'unreadable') logSecretUnreadable(user.id);
			} else if (RECOVERY_CODE_PATTERN.test(code)) {
				verdict = (await consumeRecoveryCode(user.id, code, origin)) ? 'accepted' : 'wrong';
				refused = 'wrong_recovery_code';
			}

			if (verdict !== 'accepted') {
				// A secret that does not decrypt (#904) refuses every code, so a code typed against it
				// is not a guess and costs nothing: the advice below sends the owner to a recovery code.
				codeWrong = verdict !== 'unreadable';
				refuseSignIn(setHeaders, ip, origin, {
					step: 'second_factor',
					reason: refused,
					userId: user.id
				});
				// A spent code says so (#818): whoever typed it twice needs the next one, not a clock
				// check. Nothing in that is usable: the password is already proven at this step, and a
				// spent step is never accepted again. A secret that does not decrypt says so too (#904):
				// no code from the app can pass, and a recovery code still can, which is what to do next.
				if (verdict === 'reused') return fail(400, { error: m.totp_error_code_reused() });
				if (verdict === 'unreadable') return fail(400, { error: m.totp_error_secret_unreadable() });
				return invalid();
			}

			await ensureDefaultCategoriesSeeded(user.id);
			await ensureDefaultRulesSeeded(user.id);
			// The challenge is claimed in the session's own transaction (#923): one ended since the read
			// above, by a password change, turning two-factor off or « log out other sessions », is sent
			// back to the password step.
			let newBrowser: boolean;
			try {
				({ newBrowser } = await createSession(user.id, cookies, origin, (tx) =>
					claimMfaChallenge(tx, challenge.id)
				));
			} catch (caught) {
				if (caught instanceof TemporaryPasswordEnded) return ended();
				if (!(caught instanceof SignInSuperseded)) throw caught;
				refuseSignIn(setHeaders, ip, origin, {
					step: 'second_factor',
					reason: 'superseded',
					userId: user.id
				});
				clearMfaChallengeCookie(cookies);
				throw redirect(303, '/login');
			}
			clearMfaChallengeCookie(cookies);
			logSignInSucceeded(ip, user.id, factor);
			if (newBrowser) {
				sendSecurityNotice({ to: user.email, kind: 'sign_in', locale: getLocale(), origin });
			}

			redirectAfterSignIn(url);
		} finally {
			await settleAttempt(attempt.claim, codeWrong);
		}
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}
