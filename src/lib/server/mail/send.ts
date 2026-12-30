import { createTransport } from 'nodemailer';
import { log } from '$lib/server/logging';
import type { MailOutcome, MailPurpose } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import type { MailServer } from './server';

/**
 * THE ONE PATH OUT for mail (#1735). The server is the operator's (`readMailServer`), the encryption
 * is required and its certificate checked, and a failure says only which of a few kinds it is: what
 * the server wrote can quote an address or a password, so of its answer only the number is kept.
 *
 * Nothing is tried again here: after a cut the message may have been taken, and a second one is
 * worse than none.
 */

const STEP_TIMEOUT_MS = 10_000;
/** For the whole exchange: a server that answers a byte at a time never times out on one step. */
const DEADLINE_MS = 25_000;

export interface MailMessage {
	/** One address, as a member confirmed it. */
	to: string;
	subject: string;
	text: string;
}

export interface MailResult {
	outcome: MailOutcome;
	/** The three figures the server refused with, which its own documentation explains. */
	reply?: number;
}

export async function sendMail(
	server: MailServer,
	message: MailMessage,
	purpose: MailPurpose,
	{
		deadlineMs = DEADLINE_MS,
		stepMs = STEP_TIMEOUT_MS
	}: { deadlineMs?: number; stepMs?: number } = {}
): Promise<MailResult> {
	const result = await send(server, message, stepMs, AbortSignal.timeout(deadlineMs));
	log({
		event: E.mailSend,
		attributes: {
			[A.mailPurpose]: purpose,
			[A.mailOutcome]: result.outcome,
			...(result.reply !== undefined && { [A.mailReply]: result.reply })
		}
	});
	return result;
}

async function send(
	{ host, port, encryption, auth, from }: MailServer,
	{ to, subject, text }: MailMessage,
	stepMs: number,
	signal: AbortSignal
): Promise<MailResult> {
	const transport = createTransport({
		host,
		port,
		secure: encryption === 'tls',
		requireTLS: encryption === 'starttls',
		ignoreTLS: encryption === 'off',
		...(auth && { auth }),
		dnsTimeout: stepMs,
		connectionTimeout: stepMs,
		greetingTimeout: stepMs,
		// Longer, so a server that never says a first word is told from one that stops answering.
		socketTimeout: 2 * stepMs,
		// A message is text written here: the library never has a file or an address to open.
		disableFileAccess: true,
		disableUrlAccess: true
	});
	try {
		await transport.sendMail({
			// As objects, and the envelope apart, so no address goes through the library's parser.
			from: { name: 'BudgetPilot', address: from },
			to: { name: '', address: to },
			envelope: { from, to: [to] },
			subject,
			text,
			headers: { 'Auto-Submitted': 'auto-generated' },
			signal
		});
		return { outcome: 'sent' };
	} catch (caught) {
		if (signal.aborted) return { outcome: 'timeout' };
		return readFailure(caught as SmtpFailure);
	} finally {
		transport.close();
	}
}

type SmtpFailure = Error & {
	code?: string;
	/** What Node called it, before the library put its own code over it. */
	originalCode?: string;
	timeoutType?: string;
	command?: string;
	responseCode?: number;
};

function readFailure({
	code,
	originalCode = '',
	timeoutType,
	command,
	responseCode: reply
}: SmtpFailure): MailResult {
	const as = (outcome: MailOutcome): MailResult =>
		reply === undefined ? { outcome } : { outcome, reply };
	// Before the server's first word nothing was handed over; after it, the message may have been.
	if (timeoutType === 'SOCKET_TIMEOUT') return as('timeout');
	if (code === 'ETLS' || /^(ERR_SSL_|EPROTO$)/.test(originalCode)) return as('encryption');
	if (/CERT|^UNABLE_TO_|^INVALID_/.test(originalCode)) return as('certificate');
	// 530: a server that wants a sign-in, where none is configured, says so at the sender (RFC 4954).
	if (code === 'EAUTH' || reply === 530) return as('login');
	if (command === 'MAIL FROM') return as('sender');
	if (command === 'RCPT TO') return as('recipient');
	return as(reply === undefined ? 'unreachable' : 'refused');
}
