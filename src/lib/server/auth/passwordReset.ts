import { createHmac, timingSafeEqual } from 'node:crypto';
import * as m from '$lib/paraglide/messages';
import type { Locale } from '$lib/paraglide/runtime';
import { deriveKey } from '$lib/server/crypto';
import type { TransactionClient } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import { readChoiceSetting } from '$lib/server/env/readSetting';
import { errorFields, log, requestErrorId } from '$lib/server/logging';
import { logRateLimited } from '$lib/server/logging/authn';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { sendMail } from '$lib/server/mail/send';
import { readMailServer, type MailServer } from '$lib/server/mail/server';
import { configuredOrigin } from '$lib/server/origin';
import { UNCLAIMED } from './administrators';
import { endAllAccess } from './endAccess';
import { endOtherAlerts } from './otherAlerts';
import { claimResetMail } from './rateLimit';
import type { RequestOrigin } from './requestOrigin';
import { recordSecurityEvent } from './securityEvents';

/**
 * A FORGOTTEN PASSWORD (#2029): a link to the account's address, and the new password it allows.
 *
 * NOTHING IS STORED. The link is signed over the account, its password in force and its end, as
 * Django does: changing the password, by this link or in any other way, ends every link sent before.
 * A database put back to a copy made within the hour puts the old password back, and its links too.
 *
 * Two-factor stays on (ASVS v5.0.0-6.4.3): the next sign-in asks for its code. Without it, whoever
 * reads the mailbox can open the account, which is what a link by mail means everywhere.
 */

const LINK_LIFE_MS = 60 * 60 * 1000;
/** As `noteFailedSignIn`: what differs for an address with an account happens after the answer. */
const SEND_DELAY_MS = 1000;
const LINK = /^([a-z0-9-]{1,64})\.([a-z0-9]{1,11})\.([a-f0-9]{64})$/;

type Account = { id: string; email: string; passwordHash: string };

/** Boot check: a value that is neither `on` nor `off` stops the start. */
export function assertPasswordResetMailConfigured(): void {
	readChoiceSetting('BP_PASSWORD_RESET_MAIL');
}

/** What a link is sent through and built on, null where none can be: never the request's host. */
export function resetMail(): { server: MailServer; origin: string } | null {
	if (readChoiceSetting('BP_PASSWORD_RESET_MAIL') !== 'on') return null;
	const server = readMailServer();
	const origin = configuredOrigin(process.env);
	return server && origin ? { server, origin } : null;
}

function seal({ id, email, passwordHash }: Account, end: number): Buffer {
	return createHmac('sha256', deriveKey('password-reset v1', 32))
		.update(JSON.stringify([id, email, passwordHash, end]))
		.digest();
}

/** Ends in a digit or a letter: some mail readers leave a final `-` or `.` out of a link. */
export function signResetLink(account: Account, now: Date): string {
	const end = now.getTime() + LINK_LIFE_MS;
	return `${account.id}.${end.toString(36)}.${seal(account, end).toString('hex')}`;
}

/** The account a link still opens, or null. Reading it spends nothing. */
export async function readResetLink(token: string) {
	const [, id, written, signature] = LINK.exec(token) ?? [];
	const end = parseInt(written, 36);
	if (!id || end <= Date.now() || !resetMail()) return null;
	const account = await prisma.user.findUnique({
		where: { id },
		select: { id: true, email: true, passwordHash: true, forcePasswordChange: true }
	});
	if (!account || account.passwordHash === UNCLAIMED) return null;
	return timingSafeEqual(seal(account, end), Buffer.from(signature, 'hex')) ? account : null;
}

/**
 * Sends a link to the account at `email`, if there is one. Not awaited, and started a second after
 * the answer: nothing in the request tells an address with an account from one without. A link lost
 * to a stop or to the mail server is asked for again.
 */
export function sendResetLink(email: string, locale: Locale, ip: string): void {
	const errorId = requestErrorId() ?? crypto.randomUUID();
	setTimeout(() => {
		sendLink(email, locale, ip).catch((caught: unknown) =>
			log({
				event: E.requestFailed,
				attributes: { ...errorFields(caught), [A.httpStatus]: 500, [A.errorId]: errorId }
			})
		);
	}, SEND_DELAY_MS).unref();
}

async function sendLink(email: string, locale: Locale, ip: string): Promise<void> {
	const account = await prisma.user.findUnique({
		where: { email },
		select: { id: true, email: true, passwordHash: true }
	});
	const mail = resetMail();
	// The exact bytes, as at sign-in: MySQL also finds accented spellings of the address.
	if (!mail || account?.email !== email || account.passwordHash === UNCLAIMED) return;
	const trip = await claimResetMail(email, ip);
	if (trip) return logRateLimited('PASSWORD_RESET', trip, ip, account.id);
	const link = `${mail.origin}/reset-password#${signResetLink(account, new Date())}`;
	await sendMail(
		mail.server,
		{
			to: account.email,
			subject: m.reset_mail_subject({}, { locale }),
			text: m.reset_mail_text({ link }, { locale })
		},
		'reset_link'
	);
}

/** Tells the account's address (ASVS v5.0.0-6.3.7), with no link. Not awaited, and never throws. */
export function sendResetNotice(to: string, locale: Locale): void {
	const mail = resetMail();
	if (!mail) return;
	void sendMail(
		mail.server,
		{
			to,
			subject: m.reset_notice_subject({}, { locale }),
			text: m.reset_notice_text({}, { locale })
		},
		'reset_notice'
	);
}

/**
 * Puts the new password in force and ends every way in the account had. Written only over the
 * password the link was signed with, so a form sent twice changes it once. Answers how many access
 * tokens that revoked, or null when the link had ended meanwhile.
 */
export async function resetPassword(
	tx: TransactionClient,
	{ id, email, passwordHash }: Account,
	newPasswordHash: string,
	origin: RequestOrigin
): Promise<number | null> {
	const { count } = await tx.user.updateMany({
		where: { id, email, passwordHash },
		data: {
			passwordHash: newPasswordHash,
			forcePasswordChange: false,
			temporaryPasswordExpiresAt: null
		}
	});
	if (count === 0) return null;
	const tokens = await endAllAccess(tx, id);
	await endOtherAlerts(tx, id, origin);
	await recordSecurityEvent(tx, id, 'password_reset_by_mail', origin);
	return tokens;
}
