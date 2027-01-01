import type { Cookies } from '@sveltejs/kit';
import { NEW_TOTP_CODE_FIELD } from '$lib/domain/reauthFields';
import { commitWithRotatedToken, revokeSessionsOtherThan, type AuthUser } from '$lib/server/auth';
import { endOtherAlerts } from '$lib/server/auth/otherAlerts';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import type { RequestOrigin } from '$lib/server/auth/requestOrigin';
import { recordSecurityEvent } from '$lib/server/auth/securityEvents';
import {
	buildTotpUri,
	encryptTotpSecret,
	generateRecoveryCodes,
	generateTotpQrCodeDataUrl,
	generateTotpSecretBase32,
	hashRecoveryCode
} from '$lib/server/auth/totp';
import { judgeEnrolmentCode } from '$lib/server/auth/totpAcceptance';
import {
	logAccessTokensRevoked,
	logSecondFactorChanged,
	logSessionsRevoked
} from '$lib/server/logging/authn';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { sendSecurityNotice } from '$lib/server/auth/securityNotice';

/**
 * TURNING TWO-FACTOR ON, or setting it up again, and the only code that does: from Settings, and from
 * `/two-factor-setup` when the instance requires it (#1740).
 */

/** What an authenticator app is given: the QR code, and the same key to type. */
export interface TotpOffer {
	secretBase32: string;
	qrDataUrl: string;
}

/**
 * Persists nothing: the secret is written only once a code made from it came back (`enrolTotp`), so
 * a key that was mis-scanned never comes into force.
 */
export async function offerTotp(
	email: string,
	secretBase32 = generateTotpSecretBase32()
): Promise<TotpOffer> {
	return {
		secretBase32,
		qrDataUrl: await generateTotpQrCodeDataUrl(buildTotpUri(email, secretBase32))
	};
}

export type EnrolmentResult =
	| { ok: true; recoveryCodes: string[]; alertAddressErased: boolean }
	/** `retry` is the same key, so the member tries again without scanning another one. */
	| { ok: false; message: string; retry?: TotpOffer };

interface Enrolment {
	cookies: Cookies;
	ip: string;
	origin: RequestOrigin;
}

const posted = (form: FormData, name: string): string => {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
};

const refusedWith = async (
	user: AuthUser,
	secretBase32: string,
	message: string
): Promise<EnrolmentResult> => ({
	ok: false,
	message,
	retry: await offerTotp(user.email, secretBase32)
});

/**
 * Asks for the password beside the code: otherwise an already-open session would be enough to enrol
 * an attacker's device and be given the recovery codes.
 */
export async function enrolTotp(
	user: AuthUser,
	form: FormData,
	{ cookies, ip, origin }: Enrolment
): Promise<EnrolmentResult> {
	const secretBase32 = posted(form, 'secretBase32');
	if (!secretBase32) return { ok: false, message: m.settings_mfa_error_invalid_code() };

	// R3 on #841: the password, plus a code from the secret being enrolled (7.5.1). A wrong
	// password and a wrong code read alike (#854 class 2).
	const reauth = await reauthenticate('confirmTotpSetup', {
		user,
		ip,
		form,
		newTotpSecret: secretBase32
	});
	if (!reauth.ok) return refusedWith(user, secretBase32, reauthRefusalMessage(reauth));

	return putInForce(user, cookies, origin, {
		secretBase32,
		step: reauth.totpStep,
		kind: 'two_factor_enabled'
	});
}

/**
 * ANOTHER AUTHENTICATOR IN PLACE OF THE ONE IN FORCE, in one commit: the old one and its recovery
 * codes work until the new one has answered. Turned off first, the account would rest on its password
 * alone until the member came back to finish (the security review on #1740).
 */
export async function replaceTotp(
	user: AuthUser,
	form: FormData,
	{ cookies, ip, origin }: Enrolment
): Promise<EnrolmentResult> {
	const secretBase32 = posted(form, 'secretBase32');
	if (!secretBase32) return { ok: false, message: m.settings_mfa_error_invalid_code() };

	// First, and on its own: it says nothing of the account, whose secrets are judged below, and a
	// mistake here must not spend one of the member's recovery codes.
	const step = judgeEnrolmentCode(secretBase32, posted(form, NEW_TOTP_CODE_FIELD).trim());
	if (step === null) return refusedWith(user, secretBase32, m.settings_mfa_error_new_code());

	const reauth = await reauthenticate('replaceTotp', { user, ip, origin, form });
	if (!reauth.ok) {
		// The form holds two codes, so the sentence says which one.
		const message = reauthRefusalMessage(reauth, m.settings_mfa_error_current_proof);
		return refusedWith(user, secretBase32, message);
	}

	return putInForce(user, cookies, origin, { secretBase32, step, kind: 'two_factor_replaced' });
}

async function putInForce(
	user: AuthUser,
	cookies: Cookies,
	origin: RequestOrigin,
	{
		secretBase32,
		step,
		kind
	}: { secretBase32: string; step: number; kind: 'two_factor_enabled' | 'two_factor_replaced' }
): Promise<EnrolmentResult> {
	const recoveryCodes = generateRecoveryCodes();
	const codeHashes = await Promise.all(recoveryCodes.map((code) => hashRecoveryCode(code)));

	const { count, tokens, alertAddressErased } = await commitWithRotatedToken(
		user,
		cookies,
		async (tx) => {
			await tx.user.update({
				where: { id: user.id },
				data: {
					totpSecretEncrypted: encryptTotpSecret(secretBase32),
					totpEnabled: true,
					totpEnabledAt: new Date(),
					// The confirming code is the first one spent (#818), written with the secret it is a
					// step of, so the code typed here, which someone may have watched, cannot then sign
					// in. Not at re-authentication: see `judgeEnrolmentCode`.
					totpLastUsedStep: step
				}
			});
			await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
			await tx.recoveryCode.createMany({
				data: codeHashes.map((codeHash) => ({ userId: user.id, codeHash }))
			});
			// #949, the owner's ruling: any change to how the account signs in ends every other
			// session, as a password change does (R3 on #841). A sign-in opened before enrolment was
			// proven by the password alone, and may be the very one the owner is enrolling against.
			const ended = await revokeSessionsOtherThan(tx, user);
			const alertAddressErased = await endOtherAlerts(tx, user.id, origin);
			await recordSecurityEvent(tx, user.id, kind, origin);
			return { ...ended, alertAddressErased };
		}
	);
	logSecondFactorChanged(user.id, kind === 'two_factor_enabled' ? 'enabled' : 'replaced');
	sendSecurityNotice({ to: user.email, kind, locale: getLocale(), origin });
	logSessionsRevoked(user.id, count);
	logAccessTokensRevoked(user.id, 'other_sessions_ended', tokens);

	return { ok: true, recoveryCodes, alertAddressErased };
}
