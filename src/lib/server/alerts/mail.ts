import { randomInt, timingSafeEqual } from 'node:crypto';
import * as m from '$lib/paraglide/messages';
import type { Locale } from '$lib/paraglide/runtime';
import { normalizeEmail, validateEmail, type TransactionClient } from '$lib/server/auth';
import { decryptSecret, encryptSecret } from '$lib/server/crypto';
import { prisma } from '$lib/server/db';
import { readChoiceSetting } from '$lib/server/env/readSetting';
import type { MailOutcome } from '$lib/server/logging/events';
import type { MailContent } from '$lib/server/mail/compose';
import { sendMail, type MailResult } from '$lib/server/mail/send';
import { isMailAddress, readMailServer, type MailServer } from '$lib/server/mail/server';
import { PUSH_MAX_FAILURES } from './channels';
import { committed, type Commit } from './commit';

/**
 * Where a member's alerts go by mail (#1735): one address, kept only once the code sent to it came
 * back, so nobody's mailbox receives alerts it did not ask for. The code works once, for ten minutes
 * and five tries, and only for the member and the address it was made for.
 */

const CODE_LIFE_MS = 10 * 60_000;
export const MAIL_CODE_TRIES = 5;

/** Boot check: a value that is neither `on` nor `off` stops the start. */
export function assertAlertMailConfigured(): void {
	readChoiceSetting('BP_ALERT_MAIL');
}

/** The server alerts leave through, null when there is none or the operator closed this way out. */
export const alertMailServer = (): MailServer | null =>
	readChoiceSetting('BP_ALERT_MAIL') === 'on' ? readMailServer() : null;

export interface MailStatus {
	/** `closed` while the operator does not offer it: nothing leaves, nothing fails. */
	state: 'off' | 'working' | 'failing' | 'stopped' | 'closed';
	address: string | null;
	/** Waiting for its code. */
	pending: string | null;
}

/** What the settings screen shows, null where there is nothing to offer nor to turn off. */
export async function readMailStatus(userId: string): Promise<MailStatus | null> {
	const row = await prisma.alertMail.findUnique({ where: { userId } });
	const open = alertMailServer() !== null;
	const address = row?.address ?? null;
	if (!open && !address) return null;
	return {
		state: !open
			? 'closed'
			: !row || !address
				? 'off'
				: row.failures >= PUSH_MAX_FAILURES
					? 'stopped'
					: row.failures > 0
						? 'failing'
						: 'working',
		address,
		pending: (open && row && readPending(row, new Date())?.address) || null
	};
}

/** The one address typed, as it is stored, or null. */
export function parseMailAddress(typed: string): string | null {
	const address = validateEmail(typed);
	return address && isMailAddress(address) ? address : null;
}

/** Whether an address is the account's own, which no password is asked for. */
export const isAccountAddress = (address: string, accountEmail: string): boolean =>
	address === normalizeEmail(accountEmail);

/** How many members get their alerts by mail, for the administrator about to close it. */
export const countMailMembers = (): Promise<number> =>
	prisma.alertMail.count({
		where: { address: { not: null }, failures: { lt: PUSH_MAX_FAILURES } }
	});

type Pending = { address: string; code: string };

function readPending(
	row: { pendingEncrypted: string | null; codeExpiresAt: Date | null; codeTries: number },
	now: Date
): Pending | null {
	if (!row.pendingEncrypted || !row.codeExpiresAt || row.codeExpiresAt <= now) return null;
	try {
		return JSON.parse(decryptSecret(row.pendingEncrypted)) as Pending;
	} catch {
		return null;
	}
}

/**
 * Sends a code to `address` and keeps the two, in place of an earlier one, once the server took the
 * mail. `commit` is the route's: it also judges the session again, which may have ended meanwhile.
 */
export async function sendMailCode(
	server: MailServer,
	userId: string,
	address: string,
	locale: Locale,
	commit: Commit
): Promise<MailOutcome> {
	const code = String(randomInt(1_000_000)).padStart(6, '0');
	const codeExpiresAt = new Date(Date.now() + CODE_LIFE_MS);
	const { outcome, mayHaveArrived } = await sendMail(
		server,
		{
			to: address,
			locale,
			subject: m.alert_mail_code_subject({}, { locale }),
			picture: 'mail',
			lines: [m.alert_mail_code_line({}, { locale })],
			code,
			aside: m.alert_mail_code_aside({}, { locale })
		},
		'code'
	);
	if (outcome !== 'sent' && !mayHaveArrived) return outcome;
	const pending = {
		pendingEncrypted: encryptSecret(JSON.stringify({ address, code } satisfies Pending)),
		codeExpiresAt,
		codeTries: 0
	};
	await committed(commit, (tx) =>
		tx.alertMail.upsert({
			where: { userId },
			update: pending,
			create: { userId, failures: 0, ...pending }
		})
	);
	return 'sent';
}

const NO_PENDING = { pendingEncrypted: null, codeExpiresAt: null, codeTries: 0 };

export type CodeRefusal = 'code' | 'expired';

/**
 * Judges a code. The try is counted BEFORE the code is compared, on that very code, in the statement
 * that also checks how many are left, so a burst of guesses gets no more than one after the other.
 */
export async function judgeMailCode(
	userId: string,
	typed: string
): Promise<{ address: string; pendingEncrypted: string } | { refused: CodeRefusal }> {
	const code = typed.replace(/\s/g, '');
	if (!/^\d{6}$/.test(code)) return { refused: 'code' };
	const now = new Date();
	const row = await prisma.alertMail.findUnique({ where: { userId } });
	const pending = row && readPending(row, now);
	if (!row?.pendingEncrypted || !pending) return { refused: 'expired' };
	const { pendingEncrypted } = row;
	const { count } = await prisma.alertMail.updateMany({
		where: { userId, pendingEncrypted, codeTries: { lt: MAIL_CODE_TRIES } },
		data: { codeTries: { increment: 1 } }
	});
	if (count === 0) return { refused: 'expired' };
	if (!timingSafeEqual(Buffer.from(code), Buffer.from(pending.code)))
		return { refused: row.codeTries + 1 >= MAIL_CODE_TRIES ? 'expired' : 'code' };
	return { address: pending.address, pendingEncrypted };
}

/** Puts the confirmed address in use. False when its code was used or replaced since it was judged. */
export async function useMailAddress(
	tx: TransactionClient,
	userId: string,
	{ address, pendingEncrypted }: { address: string; pendingEncrypted: string }
): Promise<boolean> {
	const { count } = await tx.alertMail.updateMany({
		where: { userId, pendingEncrypted },
		data: { address, failures: 0, ...NO_PENDING }
	});
	return count > 0;
}

/** Drops the address waiting for its code, never the one in use. */
export async function cancelMailCode(userId: string): Promise<void> {
	await prisma.alertMail.deleteMany({ where: { userId, address: null } });
	await prisma.alertMail.updateMany({ where: { userId }, data: NO_PENDING });
}

/** Addresses whose code ran out: nothing reads them any more. */
export async function pruneMailCodes(): Promise<void> {
	const expired = { codeExpiresAt: { lte: new Date() } };
	await prisma.alertMail.deleteMany({ where: { address: null, ...expired } });
	await prisma.alertMail.updateMany({ where: expired, data: NO_PENDING });
}

/** One message to a confirmed address, which says how to stop them. */
export function sendAlertMail(
	server: MailServer,
	to: string,
	content: Omit<MailContent, 'footer' | 'picture'>,
	purpose: 'alert' | 'test'
): Promise<MailResult> {
	const footer = m.alert_mail_footer({}, { locale: content.locale });
	return sendMail(server, { to, picture: 'bell', ...content, footer }, purpose);
}

/** Counts how a message ended, on the address it went to and not on one given since. */
export async function recordMailOutcome(
	tx: Pick<TransactionClient, 'alertMail'>,
	userId: string,
	address: string,
	outcome: MailOutcome
): Promise<void> {
	// Only a refusal of the address itself can stop it: the rest is the operator's to mend.
	const [which, failures] =
		outcome === 'sent'
			? [{ gt: 0 }, 0]
			: outcome === 'recipient'
				? [undefined, { increment: 1 }]
				: [{ equals: 0 }, 1];
	await tx.alertMail.updateMany({
		where: { userId, address, failures: which },
		data: { failures }
	});
}
