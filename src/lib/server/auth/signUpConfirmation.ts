import { randomUUID } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import type { Locale } from '$lib/paraglide/runtime';
import { areSecureCookiesEnabled } from '$lib/server/cookieTransport';
import { decryptSecret, encryptSecret } from '$lib/server/crypto';
import { prisma } from '$lib/server/db';
import type { MailOutcome } from '$lib/server/logging/events';
import type { MailContent } from '$lib/server/mail/compose';
import { sendMail } from '$lib/server/mail/send';
import type { MailServer } from '$lib/server/mail/server';
import { CODE_LIFE_MS, codeMail, newCode } from './emailChange';
import type { NewMember } from './newAccount';
import { resetMail } from './passwordReset';
import type { TypedProfile } from './profile';

/**
 * THE ADDRESS OF AN OPEN SIGN-UP (#2030): the account is made once the code sent to it came back.
 *
 * NO ACCOUNT WAITS, and nothing typed is stored but the keyed hashes the limits count. The rest is encrypted in a cookie of that browser,
 * its password already hashed, and ends with its ten minutes and its five tries. Without a mail
 * server an open sign-up makes the account at once, as before.
 */

const COOKIE = 'budgetpilot_sign_up';
export const CONFIRM_PATH = '/register/confirm';

export interface PendingSignUp extends NewMember {
	/** What the tries are counted on: the text of the cookie can be written in several ways. */
	nonce: string;
	code: string;
	end: number;
}

export function readPendingSignUp(cookies: Cookies): PendingSignUp | null {
	const sealed = cookies.get(COOKIE);
	if (!sealed) return null;
	try {
		const pending = JSON.parse(decryptSecret(sealed)) as PendingSignUp;
		const { birthDate } = pending.profile;
		if (pending.end <= Date.now()) return null;
		return {
			...pending,
			profile: { ...pending.profile, birthDate: birthDate && new Date(birthDate) }
		};
	} catch {
		return null;
	}
}

export function clearPendingSignUp(cookies: Cookies): void {
	cookies.delete(COOKIE, { path: '/register', secure: areSecureCookiesEnabled() });
}

const takenMail = (locale: Locale): MailContent => ({
	locale,
	picture: 'mail',
	subject: m.sign_up_mail_subject({}, { locale }),
	lines: [m.sign_up_mail_taken({}, { locale })],
	...(resetMail() && { aside: m.sign_up_mail_forgotten({}, { locale }) })
});

/**
 * Sends the code and keeps the sign-up for it. An address that has an account gets a mail that says
 * so, without a code, and the visitor gets the same answer, the same cookie and the same wait.
 */
export async function sendSignUpCode(
	server: MailServer,
	cookies: Cookies,
	{ email, passwordHash, profile }: NewMember,
	locale: Locale
): Promise<{ taken: boolean } | { refused: Exclude<MailOutcome, 'sent'> }> {
	const code = newCode();
	const end = Date.now() + CODE_LIFE_MS;
	const taken = (await prisma.user.count({ where: { email } })) > 0;
	const { outcome, mayHaveArrived } = await sendMail(
		server,
		{
			to: email,
			...(taken
				? takenMail(locale)
				: codeMail(code, locale, {
						path: CONFIRM_PATH,
						subject: m.sign_up_mail_subject({}, { locale }),
						action: m.sign_up_mail_action({}, { locale }),
						aside: m.sign_up_mail_aside({}, { locale })
					}))
		},
		'code'
	);
	if (outcome !== 'sent' && !mayHaveArrived) return { refused: outcome };
	const pending: PendingSignUp = { nonce: randomUUID(), email, passwordHash, profile, code, end };
	cookies.set(COOKIE, encryptSecret(JSON.stringify(pending)), {
		httpOnly: true,
		sameSite: 'lax',
		secure: areSecureCookiesEnabled(),
		path: '/register',
		expires: new Date(end)
	});
	return { taken };
}

export const signUpMailError = (outcome: Exclude<MailOutcome, 'sent'>, address: string): string =>
	outcome === 'recipient' ? m.alert_mail_error_recipient({ address }) : m.alert_mail_error_failed();

/** What the form shows again, never the password. */
export function typedSignUp(
	pending: PendingSignUp | null
): { email: string; profile: TypedProfile } | null {
	if (!pending) return null;
	const { firstName, lastName, birthDate } = pending.profile;
	return {
		email: pending.email,
		profile: {
			firstName: firstName ?? '',
			lastName: lastName ?? '',
			birthDate: birthDate?.toISOString().slice(0, 10) ?? ''
		}
	};
}
