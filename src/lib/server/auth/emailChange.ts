import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { EMAIL_LINK_HASH } from '$lib/domain/emailLink';
import * as m from '$lib/paraglide/messages';
import type { Locale } from '$lib/paraglide/runtime';
import {
	BACKFILL_USER_EMAIL,
	validateNewEmail,
	type AuthUser,
	type TransactionClient
} from '$lib/server/auth';
import { areSecureCookiesEnabled } from '$lib/server/cookieTransport';
import { decryptSecret, encryptSecret } from '$lib/server/crypto';
import { prisma } from '$lib/server/db';
import type { MailOutcome } from '$lib/server/logging/events';
import type { MailContent } from '$lib/server/mail/compose';
import { sendMail } from '$lib/server/mail/send';
import { isMailAddress, type MailServer } from '$lib/server/mail/server';
import { configuredOrigin } from '$lib/server/origin';
import { moveAccountAlerts } from './alertAddresses';
import { claimEmailCodeTry, settleAttempt } from './rateLimit';
import type { RequestOrigin } from './requestOrigin';
import { recordSecurityEvent } from './securityEvents';

/**
 * A MEMBER'S NEW ADDRESS (#2030): in force once the code sent to it came back.
 *
 * No link that confirms by itself: whoever owns a mistyped address would open it, and could then choose
 * the account's password by mail. The code is worth nothing outside the session that asked for it.
 *
 * NOTHING IS STORED. What waits for its code is encrypted in a cookie of that browser, where it is
 * still there after the member went to read the mail. It ends with its ten minutes, its five tries,
 * its session, and any other change of address.
 */

export const EMAIL_CHANGE_COOKIE = 'budgetpilot_email_change';
export const CODE_LIFE_MS = 10 * 60_000;

interface PendingEmail {
	/** What the tries are counted on: the text of the cookie can be written in several ways. */
	nonce: string;
	sessionId: string;
	from: string;
	to: string;
	/** The account's last change when this was asked: another since ends it, back to `from` included. */
	last: string | null;
	code: string;
	end: number;
}

type Member = Pick<AuthUser, 'id' | 'sessionId' | 'email'>;

/** The address typed as it would be stored, or null. With a mail server, one it can write to. */
export function parseNewAddress(typed: string, server: MailServer | null): string | null {
	const address = validateNewEmail(typed);
	// The placeholder's: what tells an instance nobody signed up on yet reads that address.
	if (!address || address === BACKFILL_USER_EMAIL) return null;
	return !server || isMailAddress(address) ? address : null;
}

/**
 * The change this browser waits to confirm for this session, or null. None once the account took another
 * address since; its own is still read, for a form whose answer was lost.
 */
export function readPendingEmail(cookies: Cookies, user: Member): PendingEmail | null {
	const sealed = cookies.get(EMAIL_CHANGE_COOKIE);
	if (!sealed) return null;
	let pending: PendingEmail;
	try {
		pending = JSON.parse(decryptSecret(sealed)) as PendingEmail;
	} catch {
		return null;
	}
	if (pending.sessionId !== user.sessionId || pending.end <= Date.now()) return null;
	return [pending.from, pending.to].includes(user.email) ? pending : null;
}

/** The address waiting for its code, to show. */
export function pendingAddress(cookies: Cookies, user: Member): string | null {
	const to = readPendingEmail(cookies, user)?.to;
	return to && to !== user.email ? to : null;
}

export function clearPendingEmail(cookies: Cookies): void {
	cookies.delete(EMAIL_CHANGE_COOKIE, { path: '/', secure: areSecureCookiesEnabled() });
}

export const newCode = (): string => String(randomInt(1_000_000)).padStart(6, '0');

/**
 * With the address of the app known, a link too: it opens the page with the code filled in, which
 * still works only in the browser that asked, and waits for its button. After `#`, so it is never in
 * a request's address.
 */
export function codeMail(
	code: string,
	locale: Locale,
	{ path, action, ...words }: { path: string; action: string; subject: string; aside: string }
): MailContent {
	const origin = configuredOrigin(process.env);
	const url = `${origin}${path}${EMAIL_LINK_HASH}${code}`;
	return {
		locale,
		picture: 'mail',
		lines: [m.email_change_mail_life({}, { locale })],
		...(origin && { action: { label: action, url } }),
		code,
		...words
	};
}

const takenMail = (locale: Locale): MailContent => ({
	locale,
	picture: 'mail',
	subject: m.email_change_mail_subject({}, { locale }),
	lines: [m.email_change_mail_taken({}, { locale })],
	aside: m.email_change_mail_taken_aside({}, { locale })
});

/**
 * Sends a code to `to`. An address that another account uses gets a mail that says so, without a
 * code, and the member gets the same answer, the same cookie and the same wait.
 */
export async function sendEmailCode(
	server: MailServer,
	user: Member,
	{ to, last }: Pick<PendingEmail, 'to' | 'last'>,
	locale: Locale
): Promise<{ sealed: string; end: number } | { refused: Exclude<MailOutcome, 'sent'> }> {
	const code = newCode();
	const end = Date.now() + CODE_LIFE_MS;
	const taken = await isTaken(user.id, to);
	const { outcome, mayHaveArrived } = await sendMail(
		server,
		{
			to,
			...(taken
				? takenMail(locale)
				: codeMail(code, locale, {
						path: '/settings?view=account',
						subject: m.email_change_mail_subject({}, { locale }),
						action: m.email_change_mail_action({}, { locale }),
						aside: m.email_change_mail_aside({}, { locale })
					}))
		},
		'code'
	);
	if (outcome !== 'sent' && !mayHaveArrived) return { refused: outcome };
	const pending: PendingEmail = {
		nonce: randomUUID(),
		sessionId: user.sessionId,
		from: user.email,
		to,
		last,
		code,
		end
	};
	return { sealed: encryptSecret(JSON.stringify(pending)), end };
}

export function keepPendingEmail(
	cookies: Cookies,
	{ sealed, end }: { sealed: string; end: number }
): void {
	cookies.set(EMAIL_CHANGE_COOKIE, sealed, {
		httpOnly: true,
		sameSite: 'lax',
		secure: areSecureCookiesEnabled(),
		path: '/',
		expires: new Date(end)
	});
}

/** Not by the member: MariaDB finds « é » under « e », so their old address by its plain form. */
async function isTaken(userId: string, email: string): Promise<boolean> {
	return (await prisma.user.count({ where: { email, NOT: { id: userId } } })) > 0;
}

/** The id of the account's last change of address, as its security activity has it. */
export async function lastEmailChange(
	db: Pick<TransactionClient, 'securityEvent'>,
	userId: string
): Promise<string | null> {
	const event = await db.securityEvent.findFirst({
		where: { userId, kind: 'email_changed' },
		orderBy: { occurredAt: 'desc' },
		select: { id: true }
	});
	return event?.id ?? null;
}

/** Judges a code typed. The try is counted before it is compared, so a burst gets no more than five. */
export async function judgeEmailCode(
	{ nonce, code }: Pick<PendingEmail, 'nonce' | 'code'>,
	typed: string,
	ip: string
): Promise<'right' | 'code' | 'expired'> {
	const given = typed.replace(/\s/g, '');
	if (!/^\d{6}$/.test(given)) return 'code';
	const attempt = await claimEmailCodeTry(nonce, ip);
	if ('trip' in attempt) return 'expired';
	const right = timingSafeEqual(Buffer.from(given), Buffer.from(code));
	await settleAttempt(attempt.claim, !right);
	return right ? 'right' : 'code';
}

export interface EmailChange {
	from: string;
	to: string;
	/** As in `PendingEmail`. Null too without a code, where nothing waited. */
	last: string | null;
	/** Its code came back. */
	confirmed: boolean;
}

/**
 * Puts the new address in force, over the one it was asked from: a form sent twice changes it once.
 * `superseded` when the account took another address since.
 */
export async function writeNewEmail(
	tx: TransactionClient,
	userId: string,
	{ from, to, last, confirmed }: EmailChange,
	origin: RequestOrigin
): Promise<'changed' | 'already' | 'superseded'> {
	const isCurrent = !confirmed || last === (await lastEmailChange(tx, userId));
	const { count } = isCurrent
		? await tx.user.updateMany({ where: { id: userId, email: from }, data: { email: to } })
		: { count: 0 };
	if (count === 0) {
		const now = await tx.user.count({ where: { id: userId, email: to } });
		return now > 0 ? 'already' : 'superseded';
	}
	await moveAccountAlerts(tx, userId, from, confirmed ? to : null);
	await recordSecurityEvent(tx, userId, 'email_changed', origin);
	return 'changed';
}
